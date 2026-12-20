import { execFile } from 'node:child_process';

import { Cause, Context, Effect, Exit, Schema } from 'effect';
import { describe, expect, expectTypeOf, it, vi } from 'vite-plus/test';

import { Checker, Expr, Spec } from '../../src/index.ts';
import { compile } from '../../src/internal/compile.ts';
import { Tlc } from '../../src/Tlc.ts';
import { checkWith, conformance, tlc, tlcOptions } from './providers.ts';

vi.mock('node:child_process', { spy: true });

class Increment extends Context.Service<Increment, number>()('test/Increment') {}

const Counter = Spec.define('Counter', Schema.Struct({ limit: Schema.Natural }), function* ({ limit }) {
  const count = yield* Spec.state('current count', Schema.Natural);
  yield* Spec.init(Expr.eq(count, 0));
  yield* Spec.action('Add one step', {
    when: Expr.lt(count, limit),
    updates: [Spec.set(count, Expr.add(count, yield* Increment))],
  });
  yield* Spec.action('Reset', { when: Expr.eq(count, limit), updates: [Spec.set(count, 0)] });
  yield* Spec.invariant('WithinLimit', Expr.lte(count, limit));
});

const Retry = Spec.define('Retry', Schema.Boolean, function* (atomic) {
  const phase = yield* Spec.state('phase', Schema.Literals(['ready', 'pending', 'down', 'replied']));
  const receipt = yield* Spec.state('receipt', Schema.Boolean);
  const commits = yield* Spec.state('commits', Schema.Natural);
  yield* Spec.init(Expr.eq(phase, 'ready'));
  yield* Spec.init(Expr.eq(receipt, false));
  yield* Spec.init(Expr.eq(commits, 0));

  const ready = Expr.eq(phase, 'ready');
  const pending = Expr.eq(phase, 'pending');
  const save = [Spec.set(receipt, true), Spec.set(phase, 'replied')];
  yield* Spec.action('Commit', {
    when: Expr.and(ready, Expr.not(receipt)),
    updates: [Spec.set(commits, Expr.add(commits, 1)), ...(atomic ? save : [Spec.set(phase, 'pending')])],
  });
  if (!atomic) {
    yield* Spec.action('Save', { when: pending, updates: save });
  }
  yield* Spec.action('Crash', {
    when: Expr.or(pending, Expr.eq(phase, 'replied')),
    updates: [Spec.set(phase, 'down')],
  });
  yield* Spec.action('Retry', { when: Expr.eq(phase, 'down'), updates: [Spec.set(phase, 'ready')] });
  yield* Spec.action('ReturnReceipt', { when: Expr.and(ready, receipt), updates: [Spec.set(phase, 'replied')] });
  yield* Spec.invariant('AtMostOnce', Expr.lte(commits, 1));
});

it('accepts only a completed model and preserves independent snapshots for compilation', () => {
  expectTypeOf<Spec.Model>().not.toExtend<Parameters<typeof Spec.check>[0]>();
  expectTypeOf(Effect.void).not.toExtend<Parameters<typeof Spec.check>[0]>();
  expectTypeOf(Spec.state('x', Schema.Int)).not.toExtend<Parameters<typeof Spec.check>[0]>();
  const build = Counter({ limit: 10 });
  const one = Effect.runSync(Effect.provideService(build, Increment, 1));
  const three = Effect.runSync(Effect.provideService(build, Increment, 3));
  expect(compile(three).module).toContain('+ (3)');
  expect(compile(one).module).toContain('+ (1)');
});

const Shared = Spec.define(
  'Shared',
  Schema.Struct({ depth: Schema.Natural, initial: Schema.Int, identical: Schema.Boolean }),
  function* ({ depth, initial, identical }) {
    const n = yield* Spec.state('n', Schema.Int);
    yield* Spec.init(Expr.eq(n, initial));
    yield* Spec.action('Stay', { updates: [Spec.set(n, n)] });
    let ok = Expr.eq(n, 0);
    for (let i = 0; i < depth; i++) {
      ok = Expr.or(ok, identical ? ok : Expr.not(ok));
    }
    yield* Spec.invariant('Zero', ok);
  },
);

it('compiles deep shared expressions without recursive or exponential expansion', () => {
  const source = compile(Effect.runSync(Shared({ depth: 10_000, initial: 0, identical: false }))).module;
  expect(source.match(/\\\//gu)).toHaveLength(10_000);
});

it.each(['', 'missing.jar', 'package.json'])('rejects an unprovisioned or mismatched jar %s', async jar => {
  const check = checkWith(Tlc.layer({ ...tlcOptions, jar }));
  expect(await Effect.runPromise(Effect.flip(check(Retry(true))))).toMatchObject({ _tag: 'CheckerError' });
});

conformance('safety', (check, layer) => {
  it('distinguishes identical inputs with different injected increments', async () => {
    const program = Spec.check(Counter({ limit: 10 }));
    const [pass, fail] = await Effect.runPromise(
      Effect.all([Effect.provideService(program, Increment, 1), Effect.provideService(program, Increment, 3)], {
        concurrency: 2,
      }).pipe(Effect.provide(layer)),
    );
    expect(pass).toMatchObject({ _tag: 'Passed', distinctStates: 11, initialStates: 1 });
    expect(fail.evidence.artifacts.module).not.toBe(pass.evidence.artifacts.module);
    expect(fail).toMatchObject({ _tag: 'Violation', property: 'WithinLimit' });
    if (fail._tag !== 'Violation') {
      throw new Error('Expected violation');
    }
    expect(fail.trace.map(step => step.state['current count'])).toEqual([0, 3, 6, 9, 12]);
    expect(fail.trace[1]?.action).toBe('Add one step');
  });

  it('exposes the crash window and checks the atomic repair', async () => {
    const split = await Effect.runPromise(check(Retry(false)));
    expect(split).toMatchObject({ _tag: 'Violation', property: 'AtMostOnce' });
    if (split._tag !== 'Violation') {
      throw new Error('Expected violation');
    }
    expect(split.trace.map(step => step.action)).toEqual([undefined, 'Commit', 'Crash', 'Retry', 'Commit']);
    expect(split.trace.at(-1)?.state).toMatchObject({ commits: 2, receipt: false });
    expect(await Effect.runPromise(check(Retry(true)))).toMatchObject({ _tag: 'Passed', distinctStates: 4 });
  });

  it('evaluates overlapping true guard alternatives once per action', async () => {
    const Overlap = Spec.define('Overlap', function* () {
      const n = yield* Spec.state('n', Schema.Int);
      yield* Spec.init(Expr.eq(n, 0));
      let guard = Expr.eq(n, 0);
      for (let i = 1; i <= 12; i++) {
        guard = Expr.and(guard, Expr.or(Expr.lte(n, i), Expr.gte(n, -i)));
      }
      yield* Spec.action('Stay', { when: guard, updates: [Spec.set(n, n)] });
    });
    expect(await Effect.runPromise(check(Overlap()))).toMatchObject({
      _tag: 'Passed',
      distinctStates: 1,
      generatedStates: 2,
    });
  });

  it('treats overflow as evaluation failure, not a finding', async () => {
    const Overflow = Spec.define('Overflow', Schema.Void, function* () {
      const n = yield* Spec.state('n', Schema.Int);
      yield* Spec.init(Expr.eq(n, 2_147_483_647));
      yield* Spec.action('Overflow', { updates: [Spec.set(n, Expr.add(n, 1))] });
    });
    expect(await Effect.runPromise(Effect.flip(check(Overflow(undefined))))).toMatchObject({
      _tag: 'CheckerError',
      message: expect.stringContaining('Overflow'),
    });
  });
});

describe.skipIf(!tlcOptions.jar)('official TLC', () => {
  const check = checkWith(tlc);
  it('requires nonempty completion evidence even when a provider reports success', async () => {
    const program = Effect.gen(function* () {
      const provider = yield* Checker;
      const checked = Spec.check(Retry(true));
      const model = yield* Retry(true);
      const completed = yield* provider.run(compile(model), {});
      if (completed._tag !== 'Completed') {
        return yield* new Spec.CheckerError({ message: 'Expected a completed reference search' });
      }
      const interrupted = Checker.of({
        run: () =>
          Effect.succeed({ ...completed, _tag: 'Inconclusive' as const, reason: 'timeout' as const, initialStates: 0 }),
      });
      const timeout = yield* Effect.provideService(checked, Checker, interrupted);
      expect(timeout).toMatchObject({ _tag: 'Inconclusive', reason: 'timeout', initialStates: 0 });
      for (const initialStates of [0, undefined, -1]) {
        const missing = Checker.of({ run: () => Effect.succeed({ ...completed, initialStates }) });
        const error = yield* Effect.flip(Effect.provideService(checked, Checker, missing));
        expect(error._tag).toBe(initialStates === 0 ? 'InvalidModel' : 'CheckerError');
      }
    });
    await Effect.runPromise(program.pipe(Effect.provide(tlc)));
  });

  it('checks shared predicates with TLC', async () => {
    expect(await Effect.runPromise(check(Shared({ depth: 10, initial: 0, identical: false })))).toMatchObject({
      _tag: 'Passed',
      distinctStates: 1,
    });
  });

  it.each([
    [0, 'Passed'],
    [1, 'Violation'],
  ] as const)('checks repeated identical operands from n = %i', async (initial, verdict) => {
    const model = Shared({ depth: 32, initial, identical: true });
    expect(await Effect.runPromise(check(model, { timeoutMs: 8000 }))).toMatchObject({ _tag: verdict });
  });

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

  it('keeps budget exhaustion, and JVM failures separate', async () => {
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
