import type { ChildProcess, ExecException } from 'node:child_process';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { addAbortListener } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join, resolve, sep } from 'node:path';

import { queryOptions } from '../checker-options.ts';
import type { QueryOptions } from '../checker-options.ts';
import { CheckerError } from '../Checker.ts';
import type { CheckOptions } from '../Checker.ts';
import type { Artifacts } from '../tla/compile.ts';
import type { TlcEvidence } from './evidence.ts';

const digest = 'b6cd3c359d6b9f5ee8af6699fb8e0e87606cbbff644954fbe79fd8f4b68da6f7';
const args = [
  '-XX:+UseParallelGC',
  '-Xmx512m',
  '-Duser.language=en',
  '-Duser.country=US',
  '-showversion',
  '-cp',
  'tla2tools.jar',
  'tlc2.TLC',
  '-workers',
  '1',
  '-fp',
  '0',
  '-seed',
  '1',
  '-tool',
  '-dumpTrace',
  'json',
  'trace.json',
  'Model',
];

export interface Options {
  /** Path to the official v1.8.0 tla2tools.jar. */
  readonly jar: string;
  /** Executable path or command name. */
  readonly java: string;
}

async function io<A>(message: string, task: () => Promise<A>): Promise<A> {
  try {
    return await task();
  } catch (error) {
    throw new CheckerError({ message: message + ': ' + String(error) });
  }
}

async function launch(cwd: string, java: string, { signal, timeoutMs }: QueryOptions) {
  signal?.throwIfAborted();
  const output = Promise.withResolvers<{ error: ExecException | null; stdout: string; stderr: string }>();
  let child: ChildProcess;
  try {
    child = execFile(
      java,
      args,
      { cwd, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, killSignal: 'SIGKILL' },
      (error, stdout, stderr) => output.resolve({ error, stdout, stderr }),
    );
  } catch (error) {
    const reason = error instanceof Error && 'code' in error ? String(error.code) : 'process error';
    throw new CheckerError({ message: 'Cannot run Java 21: ' + reason });
  }
  const abort =
    signal &&
    addAbortListener(signal, () => {
      child.kill('SIGKILL');
    });
  let deadlineSent = false;
  const timer = setTimeout(() => {
    if (child.pid && !child.killed && child.exitCode === null && child.signalCode === null) {
      deadlineSent = child.kill('SIGKILL');
    }
  }, timeoutMs);

  // execFile can call back on 'error' before the process and its stdio have closed.
  await new Promise<void>(resolve => {
    child.once('close', () => resolve());
  });
  clearTimeout(timer);
  abort?.[Symbol.dispose]();
  signal?.throwIfAborted();
  const { error, stdout, stderr } = await output.promise;
  // A signal accepted by kill() can race with an already completed numeric exit.
  const timedOut = deadlineSent && child.signalCode === 'SIGKILL';
  if (error && typeof error.code !== 'number' && !(timedOut && error.signal === 'SIGKILL')) {
    // execFile's message may include the full stderr, including Java option values.
    const reason = error.signal ?? error.code ?? 'process error';
    throw new CheckerError({ message: 'Cannot run Java 21: ' + reason });
  }
  return { status: child.exitCode, stdout, stderr, timedOut };
}

async function execute(cwd: string, artifacts: Artifacts, options: Options & QueryOptions): Promise<TlcEvidence> {
  const { jar, java, signal } = options;
  const bytes = await io('Cannot read TLC v1.8.0 JAR at ' + jar, () => readFile(jar, { signal }));
  signal?.throwIfAborted();
  if (createHash('sha256').update(bytes).digest('hex') !== digest) {
    throw new CheckerError({ message: 'Expected the TLC v1.8.0 JAR with SHA-256 ' + digest });
  }
  // Execute the bytes we verified, not a path that may have changed since verification.
  await io('Cannot prepare TLC files', async () => {
    await writeFile(join(cwd, 'tla2tools.jar'), bytes, { signal });
    await writeFile(join(cwd, 'Model.tla'), artifacts.module, { signal });
    await writeFile(join(cwd, 'Model.cfg'), artifacts.config, { signal });
  });
  const output = await launch(cwd, java, options);
  const messages = Array.from(
    output.stdout.matchAll(/@!@!@STARTMSG (\d+):(\d+) @!@!@\r?\n([\s\S]*?)\r?\n@!@!@ENDMSG \1 @!@!@/gu),
    match => ({ code: Number(match[1]), severity: Number(match[2]), text: match[3] ?? '' }),
  );
  if (!output.timedOut && output.status !== 0 && messages.length === 0) {
    // Java echoes environment options to stderr, including their values.
    if (/^Unrecognized (?:VM )?option[: ]/mu.test(output.stderr)) {
      throw new CheckerError({
        message:
          'Java failed to start: unrecognized JVM option. Check JAVA_TOOL_OPTIONS, JDK_JAVA_OPTIONS and _JAVA_OPTIONS.',
      });
    }
    if (
      [output.stdout, output.stderr].some(stream =>
        /^Error occurred during initialization of VM|^Error: Could not create the Java Virtual Machine/mu.test(stream),
      )
    ) {
      throw new CheckerError({ message: 'Java failed to start. Check JVM options and available memory.' });
    }
  }
  const trace = await io('Cannot read TLC trace', async () => {
    try {
      return await readFile(join(cwd, 'trace.json'), { encoding: 'utf8', signal });
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') {
        return;
      }
      throw error;
    }
  });
  return {
    _tag: 'Tlc',
    artifacts,
    messages,
    trace,
    status: output.status,
    timedOut: output.timedOut,
    checker: {
      release: 'v1.8.0',
      jar,
      sha256: digest,
      version: messages.find(m => m.code === 2262)?.text,
      jvm: output.stderr.match(/^(?:openjdk|java) version "[^"]+"/mu)?.[0] ?? '',
      command: [java, ...args],
      timeoutMs: options.timeoutMs,
    },
  };
}

// On POSIX, the filesystem must follow a symlink before interpreting a subsequent '..'.
// path.resolve would remove both components before opening the file.
function anchor(path: string) {
  if (sep === '/' && path.split('/').includes('..')) {
    return isAbsolute(path) ? path : process.cwd() + '/' + path;
  }
  return resolve(path);
}

export async function run(artifacts: Artifacts, options: Options & CheckOptions): Promise<TlcEvidence> {
  const { timeoutMs, signal } = queryOptions(options);
  // Capture paths before any asynchronous work: a later chdir must not change replay evidence.
  const jar = anchor(options.jar);
  const java = options.java.includes('/') || options.java.includes(sep) ? anchor(options.java) : options.java;
  try {
    const cwd = await io('Cannot create TLC directory', () => mkdtemp(join(tmpdir(), 'fudokit-')));
    try {
      return await execute(cwd, artifacts, { jar, java, signal, timeoutMs });
    } finally {
      await io('Cannot remove TLC directory', () => rm(cwd, { recursive: true, force: true }));
    }
  } finally {
    // Cancellation during file I/O or cleanup must surface the caller's reason, not Node's AbortError.
    signal?.throwIfAborted();
  }
}
