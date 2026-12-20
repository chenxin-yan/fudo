import { Context, Effect, Schema } from 'effect';
import { expect, expectTypeOf, it } from 'vite-plus/test';

import { Checker, Expr, Spec } from '../../src/index.ts';
import { compile } from '../../src/tla/compile.ts';
import { conformance } from './providers.ts';
import { Retry } from './retry.ts';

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
    await Effect.runPromise(program.pipe(Effect.provide(layer)));
  });

  it('checks shared predicates', async () => {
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
});
