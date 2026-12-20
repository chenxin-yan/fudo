import { execFile } from 'node:child_process';

import { Cause, Effect, Exit, Schema } from 'effect';
import { describe, expect, it, vi } from 'vite-plus/test';

import { Expr, Spec } from '../../src/index.ts';
import { Tlc } from '../../src/Tlc.ts';
import { checkWith, tlc, tlcOptions } from './providers.ts';
import { Retry } from './retry.ts';

vi.mock('node:child_process', { spy: true });

it.each(['', 'missing.jar', 'package.json'])('rejects an unprovisioned or mismatched jar %s', async jar => {
  const check = checkWith(Tlc.layer({ ...tlcOptions, jar }));
  expect(await Effect.runPromise(Effect.flip(check(Retry(true))))).toMatchObject({ _tag: 'CheckerError' });
});

describe.skipIf(!tlcOptions.jar)('official TLC', () => {
  const check = checkWith(tlc);
  it('evaluates concrete invariants against actual states and excludes JVM option values from replay', async () => {
    const Positive = Spec.define('Positive', Schema.Boolean, function* (empty) {
      const n = yield* Spec.state('n', Schema.Int);
      yield* Spec.init(Expr.eq(n, 0));
      if (empty) {
        yield* Spec.init(Expr.eq(n, 1));
      }
      yield* Spec.action('Stay', { updates: [Spec.set(n, n)] });
      yield* Spec.invariant('TypeOK', Expr.gt(0, 0));
    });
    vi.stubEnv('JAVA_TOOL_OPTIONS', '-Dreview.label=example_marker');
    try {
      const result = await Effect.runPromise(check(Positive(false)));
      expect(result).toMatchObject({
        _tag: 'Violation',
        reason: 'invariant',
        property: 'TypeOK',
        trace: [{ state: { n: 0 } }],
      });
      expect(result.evidence._tag).toBe('Tlc');
      expect(result.evidence.checker.jvm).toContain('version');
      expect(JSON.stringify(result.evidence)).not.toContain('example_marker');
      expect(await Effect.runPromise(Effect.flip(check(Positive(true))))).toMatchObject({ _tag: 'InvalidModel' });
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
      const error = await Effect.runPromise(Effect.flip(check(Retry(true))));
      expect(error).toMatchObject({
        _tag: 'CheckerError',
        message: expect.stringContaining(diagnostic),
      });
      expect(error.message).not.toContain('example_marker');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  const spin = Spec.define('Spin', Schema.Void, function* () {
    const n = yield* Spec.state('n', Schema.Natural);
    yield* Spec.init(Expr.eq(n, 0));
    yield* Spec.action('Count', { updates: [Spec.set(n, Expr.add(n, 1))] });
  });

  it('does not expose JVM option values when Java is terminated externally', async () => {
    vi.stubEnv('JAVA_TOOL_OPTIONS', '-Dreview.label=example_marker');
    const controller = new AbortController();
    const launch = vi.mocked(execFile).mockClear();
    const running = Effect.runPromiseExit(check(spin(undefined)), { signal: controller.signal });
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
      const exit = await running;
      if (!Exit.isFailure(exit)) {
        throw new Error('Expected a checker failure');
      }
      const error = Cause.squash(exit.cause);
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
    const interrupted = Effect.runPromiseExit(check(spin(undefined)), { signal: controller.signal });
    try {
      const child = await vi.waitFor(() => {
        const result = launch.mock.results[0];
        if (result?.type !== 'return' || !result.value.pid) {
          throw new Error('Waiting for JVM');
        }
        return result.value;
      });
      const other = Effect.runPromise(check(Retry(true)));
      controller.abort();
      const exit = await interrupted;
      expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(true);
      expect(child.signalCode).toBe('SIGKILL');
      expect(await other).toMatchObject({ _tag: 'Passed' });
    } finally {
      controller.abort();
    }
  });

  it('keeps budget exhaustion and JVM failures separate', async () => {
    expect(await Effect.runPromise(check(Retry(true), { timeoutMs: 1 }))).toMatchObject({ _tag: 'Inconclusive' });
    for (const java of ['missing-java', 'false', 'java\0']) {
      expect(
        await Effect.runPromise(Effect.flip(checkWith(Tlc.layer({ ...tlcOptions, java }))(Retry(true)))),
      ).toMatchObject({
        _tag: 'CheckerError',
      });
    }
  });
});
