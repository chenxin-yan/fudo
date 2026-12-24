import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { getEventListeners } from 'node:events';
import { existsSync } from 'node:fs';
import { readFile, realpath } from 'node:fs/promises';
import { isAbsolute } from 'node:path';

import { describe, expect, it, vi } from 'vite-plus/test';

import { Tlc } from '../../src/checker-public.ts';
import { Expr, Schema, Spec } from '../../src/index.ts';
import { checkWith, tlc, tlcOptions } from '../support/providers.ts';
import { Retry } from '../support/retry.ts';

vi.mock('node:child_process', { spy: true });

it('requires a trusted JAR path instead of looking in the working directory', async () => {
  vi.stubEnv('TLA2TOOLS_JAR', undefined);
  try {
    const check = checkWith(Tlc.checker());
    await expect(check(Retry(true))).rejects.toThrow('TLA2TOOLS_JAR');
  } finally {
    vi.unstubAllEnvs();
  }
});

it.each(['', 'missing.jar'])('rejects an empty or missing JAR path %s before starting Java', async jar => {
  const launch = vi.mocked(execFile).mockClear();
  const check = checkWith(Tlc.checker({ ...tlcOptions, jar }));
  await expect(check(Retry(true))).rejects.toBeInstanceOf(Spec.CheckerError);
  expect(launch).not.toHaveBeenCalled();
});

describe.skipIf(!tlcOptions.jar)('official TLC', () => {
  const check = checkWith(tlc);

  it('decodes a fair cycle that returns to the initial state instead of stuttering', async () => {
    // WF prohibits stuttering here. Some TLC builds disagree with their own JSON closing edge
    // on this negated leads-to property (https://github.com/tlaplus/tlaplus/issues/1559).
    const result = await tlc.run(
      {
        name: 'Toggle',
        temporal: 'Progress',
        fairness: [{ action: 'Next', kind: 'weak' }],
        names: { states: { on: 'on' }, actions: { Enable: 'Enable', Disable: 'Disable' }, invariants: {}, strings: {} },
        module: String.raw`---- MODULE Model ----
VARIABLE on
Enable == ~on /\ on' = TRUE
Disable == on /\ on' = FALSE
Next == Enable \/ Disable
Behavior == (on = FALSE) /\ [][Next]_on /\ WF_on(Next)
Progress == ~(on ~> ~on)
====`,
        config: 'SPECIFICATION Behavior\nPROPERTY Progress\n',
      },
      {},
    );
    expect(result).toMatchObject({
      _tag: 'ViolatedProgress',
      trace: [{ state: { on: false } }, { state: { on: true }, action: 'Enable' }],
      loop: { _tag: 'Cycle', action: 'Disable', toIndex: 0 },
    });
  });

  it('captures environment defaults when the checker is created and lets explicit paths win', async () => {
    vi.stubEnv('TLA2TOOLS_JAR', tlcOptions.jar);
    vi.stubEnv('TLC_JAVA', tlcOptions.java);
    try {
      const fromEnv = Tlc.checker();
      vi.stubEnv('TLA2TOOLS_JAR', 'missing.jar');
      vi.stubEnv('TLC_JAVA', 'missing-java');
      const explicit = Tlc.checker(tlcOptions);
      for (const provider of [fromEnv, explicit]) {
        const { evidence } = await checkWith(provider)(Retry(true));
        if (evidence._tag !== 'Tlc') {
          throw new Error('Expected TLC evidence');
        }
        expect(evidence.checker.version).toMatch(/^TLC2 Version /u);
        expect(evidence.checker.sha256).toBe(
          createHash('sha256')
            .update(await readFile(tlcOptions.jar))
            .digest('hex'),
        );
        expect(isAbsolute(evidence.checker.jar)).toBe(true);
        expect(await realpath(evidence.checker.jar)).toBe(await realpath(tlcOptions.jar));
      }
      await expect(checkWith(Tlc.checker())(Retry(true))).rejects.toThrow('missing.jar');
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it('evaluates concrete invariants against actual states and excludes JVM option values from replay', async () => {
    const Positive = Spec.define('Positive', {
      input: Schema.boolean(),
      state: { n: Schema.integer() },
      rules: ({ n }, empty) => [
        Spec.init(n.eq(0)),
        ...(empty ? [Spec.init(n.eq(1))] : []),
        Spec.action('Stay', { updates: [Spec.set(n, n)] }),
        Spec.invariant('TypeOK', Expr.value(0).gt(0)),
      ],
    });
    vi.stubEnv('JAVA_TOOL_OPTIONS', '-Dreview.label=example_marker');
    try {
      const result = await check(Positive(false));
      expect(result).toMatchObject({
        _tag: 'Violation',
        reason: 'invariant',
        property: 'TypeOK',
        trace: [{ state: { n: 0 } }],
      });
      expect(result.evidence._tag).toBe('Tlc');
      expect(result.evidence._tag === 'Tlc' && result.evidence.checker.jvm).toContain('version');
      expect(JSON.stringify(result.evidence)).not.toContain('example_marker');
      await expect(check(Positive(true))).rejects.toBeInstanceOf(Spec.InvalidModel);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it.each([
    ['-XX:NotAnOption=example_marker', 'unrecognized JVM option'],
    ['-Xms1g', 'Check JVM options and available memory'],
    ['-XX:+UseSerialGC', 'Check JVM options and available memory'],
  ])('explains JVM startup failure for %s without exposing environment values', async (option, diagnostic) => {
    vi.stubEnv('JAVA_TOOL_OPTIONS', '-Dreview.label=example_marker ' + option);
    try {
      const failure = await check(Retry(true)).catch((error: unknown) => error);
      expect(failure).toMatchObject({
        _tag: 'CheckerError',
        message: expect.stringContaining(diagnostic),
      });
      expect(String(failure)).not.toContain('example_marker');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  const Spin = Spec.define('Spin', {
    state: { n: Schema.natural() },
    rules: ({ n }) => [Spec.init(n.eq(0)), Spec.action('Count', { updates: [Spec.set(n, n.add(1))] })],
  });

  it('does not expose JVM option values when Java is terminated externally', async () => {
    vi.stubEnv('JAVA_TOOL_OPTIONS', '-Dreview.label=example_marker');
    const controller = new AbortController();
    const launch = vi.mocked(execFile).mockClear();
    const running = check(Spin(), { signal: controller.signal }).catch((error: unknown) => error);
    try {
      const child = await vi.waitFor(
        () => {
          const result = launch.mock.results[0];
          if (result?.type !== 'return' || !result.value.stderr?.readableDidRead) {
            throw new Error('Waiting for Java diagnostics');
          }
          return result.value;
        },
        { timeout: 5000 },
      );
      child.kill('SIGKILL');
      const error = await running;
      expect(error).toMatchObject({ _tag: 'CheckerError', message: expect.stringContaining('SIGKILL') });
      expect(String(error)).not.toContain('example_marker');
    } finally {
      controller.abort();
      vi.unstubAllEnvs();
    }
  });

  it('awaits the interrupted JVM without stopping a concurrent check', async () => {
    const controller = new AbortController();
    const launch = vi.mocked(execFile).mockClear();
    const interrupted = check(Spin(), { signal: controller.signal });
    try {
      const child = await vi.waitFor(() => {
        const result = launch.mock.results[0];
        if (result?.type !== 'return' || !result.value.pid) {
          throw new Error('Waiting for JVM');
        }
        return result.value;
      });
      const directory = launch.mock.calls[0]?.[2]?.cwd;
      const other = check(Retry(true));
      const reason = new Error('stop the first search');
      controller.abort(reason);
      await expect(interrupted).rejects.toBe(reason);
      expect(child.signalCode).toBe('SIGKILL');
      expect(directory && existsSync(directory)).toBe(false);
      expect(getEventListeners(controller.signal, 'abort')).toHaveLength(0);
      expect(await other).toMatchObject({ _tag: 'Passed' });
    } finally {
      controller.abort();
    }
  });

  it('captures options before a concurrent check can replace them', async () => {
    const first = new AbortController();
    const second = new AbortController();
    const options = { checker: tlc, signal: first.signal };
    const running = Spec.check(Retry(true), options);
    options.signal = second.signal;
    const interrupted = Spec.check(Retry(true), options);
    second.abort();
    await expect(interrupted).rejects.toBe(second.signal.reason);
    await expect(running).resolves.toMatchObject({ _tag: 'Passed' });

    class Budget {
      readonly checker = tlc;
      get timeoutMs() {
        return 1;
      }
    }
    await expect(Spec.check(Retry(true), new Budget())).resolves.toMatchObject({
      _tag: 'Inconclusive',
      reason: 'timeout',
    });
  });

  it('keeps budget exhaustion and JVM failures separate', async () => {
    expect(await check(Retry(true), { timeoutMs: 1 })).toMatchObject({ _tag: 'Inconclusive', reason: 'timeout' });
    for (const java of ['missing-java', 'false', 'java\0']) {
      const checkJava = checkWith(Tlc.checker({ ...tlcOptions, java }));
      await expect(checkJava(Retry(true))).rejects.toBeInstanceOf(Spec.CheckerError);
    }
  });
});
