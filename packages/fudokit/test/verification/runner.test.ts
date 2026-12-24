import { ChildProcess, execFile } from 'node:child_process';
import type { ExecException, ExecFileOptionsWithStringEncoding } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';

import { describe, expect, it, vi } from 'vite-plus/test';

import type { Artifacts } from '../../src/tla/compile.ts';
import { run } from '../../src/tlc/runner.ts';
import { tlcOptions } from '../support/providers.ts';

vi.mock('node:fs/promises', { spy: true });

// Substitute a controlled child for the JVM, keeping Node's actual process and stdio handling.
vi.mock('node:child_process', async importOriginal => {
  const child = await importOriginal<{ execFile: typeof execFile }>();
  const launch = (
    script: string,
    _args: ReadonlyArray<string>,
    options: ExecFileOptionsWithStringEncoding,
    callback: (error: ExecException | null, stdout: string, stderr: string) => void,
  ) => child.execFile(process.execPath, ['-e', script], options, callback);
  return { ...child, execFile: vi.fn<typeof launch>(launch) };
});

const artifacts: Artifacts = {
  name: 'Model',
  module: '',
  config: '',
  fairness: [],
  names: { states: {}, actions: {}, invariants: {}, strings: {} },
};

it.each([0, -1, 0.5, Number.NaN, 2_147_483_648])(
  'rejects invalid timeout %s before reading the JAR',
  async timeoutMs => {
    await expect(run(artifacts, { ...tlcOptions, jar: 'missing.jar', timeoutMs })).rejects.toThrow(/timeoutMs/u);
  },
);

it('records the digest of the exact bytes passed to the selected Java executable', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'fudokit-test-'));
  try {
    const jar = join(dir, 'custom.jar');
    await writeFile(jar, 'abc');
    // The controlled child above reads the private copy; it never executes the fixture.
    const java = "require('node:assert').strictEqual(require('node:fs').readFileSync('tla2tools.jar', 'utf8'), 'abc')";
    const result = await run(artifacts, { java, jar });
    expect(result.checker.sha256).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(result.status).toBe(0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

describe.skipIf(!tlcOptions.jar)('TLC process boundary', () => {
  it.skipIf(process.platform === 'win32')('lets the filesystem traverse a directory symlink before ..', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'fudokit-path-'));
    try {
      const actual = join(dir, 'distfiles', 'tla2tools.jar');
      const link = join(dir, 'tools');
      await mkdir(join(dir, 'distfiles', 'bin'), { recursive: true });
      await symlink('distfiles/bin', link);
      await copyFile(tlcOptions.jar, actual);
      for (const prefix of [link, relative(process.cwd(), link)]) {
        const jar = prefix + '/../tla2tools.jar';
        const result = await run(artifacts, { jar, java: 'process.exitCode = 0' });
        expect(result.status).toBe(0);
        expect((await stat(result.checker.jar)).ino).toBe((await stat(actual)).ino);
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('does not report a timeout when the JVM won the race with a numeric exit', async () => {
    // kill() can report signal delivery even when the process has already exited.
    const delivery = vi.spyOn(ChildProcess.prototype, 'kill').mockReturnValueOnce(true);
    try {
      const java = 'process.exitCode = 1';
      const result = await run(artifacts, { ...tlcOptions, java, timeoutMs: 1 });
      expect(delivery).toHaveBeenCalledWith('SIGKILL');
      expect(result).toMatchObject({ status: 1, timedOut: false });
    } finally {
      delivery.mockRestore();
    }
  });

  it('allows up to 32 MiB on each stream independently', async () => {
    const java = 'const data = Buffer.alloc(32 * 1024 * 1024); process.stdout.write(data); process.stderr.write(data);';
    expect(await run(artifacts, { ...tlcOptions, java })).toMatchObject({ status: 0, timedOut: false });
  });

  it.each(['stdout', 'stderr'])('rejects an extra byte on %s without exposing stderr', async stream => {
    const java =
      'const data = Buffer.alloc(32 * 1024 * 1024 + 1); data.write("example_marker"); process.' +
      stream +
      '.write(data);';
    await expect(run(artifacts, { ...tlcOptions, java })).rejects.toMatchObject({
      _tag: 'CheckerError',
      message: 'Cannot run Java 21: ERR_CHILD_PROCESS_STDIO_MAXBUFFER',
    });
  });

  it('preserves the abort reason and cleans up an interrupted file write before returning', async () => {
    const controller = new AbortController();
    const reason = new Error('interrupted during preparation');
    vi.mocked(execFile).mockClear();
    vi.mocked(rm).mockClear();
    vi.mocked(writeFile)
      .mockClear()
      .mockImplementationOnce(async () => {
        controller.abort(reason);
        throw new Error('write canceled');
      });
    await expect(run(artifacts, { ...tlcOptions, signal: controller.signal })).rejects.toBe(reason);
    expect(execFile).not.toHaveBeenCalled();
    expect(vi.mocked(writeFile).mock.calls[0]?.[2]).toMatchObject({ signal: controller.signal });
    const directory = vi.mocked(rm).mock.calls[0]?.[0];
    expect(directory && existsSync(directory)).toBe(false);
  });
});
