import { expect, expectTypeOf, it, vi } from 'vite-plus/test';

import type { QueryResult } from '../../src/Checker.ts';
import type { Checker } from '../../src/index.ts';
import { Expr, Schema, Spec } from '../../src/index.ts';
import type { Model } from '../../src/model/nodes.ts';
import { conformance } from '../support/providers.ts';
import { Retry } from '../support/retry.ts';

function counter(increment: number) {
  return Spec.define('Counter', {
    input: Schema.struct({ limit: Schema.natural() }),
    state: { 'current count': Schema.natural() },
    rules: ({ 'current count': count }, { limit }) => [
      Spec.init(count.eq(0)),
      Spec.action('Add one step', {
        when: count.lt(limit),
        updates: [Spec.set(count, count.add(increment))],
      }),
      Spec.action('Reset', { when: count.eq(limit), updates: [Spec.set(count, 0)] }),
      Spec.invariant('WithinLimit', count.lte(limit)),
    ],
  });
}

// Inspect compilation at the checker boundary without requiring an installed provider.
async function compiledModule(instance: Spec.Instance) {
  const stop = new Error('Stop after compilation');
  const run = vi.fn<Checker['run']>().mockRejectedValue(stop);
  await expect(Spec.check(instance, { checker: { run } })).rejects.toBe(stop);
  return run.mock.calls[0]?.[0].module;
}

// Use the provider's actual evidence as the baseline for malformed-result tests.
async function referenceQuery(instance: Spec.Instance, checker: Checker) {
  const run = vi.fn<Checker['run']>((artifacts, options) => checker.run(artifacts, options));
  await Spec.check(instance, { checker: { run } });
  const result = run.mock.results[0];
  if (result?.type !== 'return') {
    throw new Error('Expected a reference search');
  }
  return result.value;
}

function replay(result: QueryResult): Checker {
  return { run: () => Promise.resolve(result) };
}

it('accepts only specification instances and preserves independent snapshots for compilation', async () => {
  type Checkable = Parameters<typeof Spec.check>[0];
  expectTypeOf<Model>().not.toExtend<Checkable>();
  expectTypeOf<Promise<void>>().not.toExtend<Checkable>();
  expectTypeOf<Spec.State<number>>().not.toExtend<Checkable>();
  expectTypeOf(Retry).not.toExtend<Checkable>();
  const one = await Spec.build(counter(1)({ limit: 10 }));
  const three = await Spec.build(counter(3)({ limit: 10 }));
  expect(await compiledModule(three)).toContain('+ (3)');
  expect(await compiledModule(one)).toContain('+ (1)');
});

const Shared = Spec.define('Shared', {
  input: Schema.struct({ depth: Schema.natural(), initial: Schema.integer(), identical: Schema.boolean() }),
  state: { n: Schema.integer() },
  rules: ({ n }, { depth, initial, identical }) => {
    let ok = n.eq(0);
    for (let i = 0; i < depth; i++) {
      ok = Expr.or(ok, identical ? ok : Expr.not(ok));
    }
    return [Spec.init(n.eq(initial)), Spec.action('Stay', { updates: [Spec.set(n, n)] }), Spec.invariant('Zero', ok)];
  },
});

it('compiles deep shared expressions without recursive or exponential expansion', async () => {
  const source = await compiledModule(Shared({ depth: 10_000, initial: 0, identical: false }));
  expect(source?.match(/\\\//gu)).toHaveLength(10_000);
});

conformance('safety', (check, checker) => {
  it('records the effective per-query timeout for default and explicit budgets', async () => {
    const model = counter(1)({ limit: 2 });
    expect((await check(model)).evidence.checker.timeoutMs).toBe(30_000);
    expect((await check(model, { timeoutMs: 120_000 })).evidence.checker.timeoutMs).toBe(120_000);
  });

  it('distinguishes identical inputs with different injected increments', async () => {
    const input = { limit: 10 };
    const [pass, fail] = await Promise.all([check(counter(1)(input)), check(counter(3)(input))]);
    expect(pass).toMatchObject({ _tag: 'Passed', distinctStates: 11, initialStates: 1 });
    expect(fail.evidence.artifacts.module).not.toBe(pass.evidence.artifacts.module);
    expect(fail).toMatchObject({ _tag: 'Violation', property: 'WithinLimit' });
    if (fail._tag !== 'Violation' || fail.reason !== 'invariant') {
      throw new Error('Expected invariant violation');
    }
    expectTypeOf(fail.trace[0].state['current count']).toEqualTypeOf<number>();
    expect(fail.trace.map(step => step.state['current count'])).toEqual([0, 3, 6, 9, 12]);
    expect(fail.trace[1]?.action).toBe('Add one step');
  });

  it('exposes the crash window and checks the atomic repair', async () => {
    const split = await check(Retry(false));
    expect(split).toMatchObject({ _tag: 'Violation', property: 'AtMostOnce' });
    if (split._tag !== 'Violation' || split.reason !== 'invariant') {
      throw new Error('Expected invariant violation');
    }
    expectTypeOf(split.trace).toEqualTypeOf<Spec.Trace<typeof Retry>>();
    expect(split.trace.map(step => step.action)).toEqual([undefined, 'Commit', 'Crash', 'Retry', 'Commit']);
    expect(split.trace.at(-1)?.state).toMatchObject({ commits: 2, receipt: false });
    expect(await check(Retry(true))).toMatchObject({ _tag: 'Passed', distinctStates: 4 });
  });

  it('evaluates overlapping true guard alternatives once per action', async () => {
    const Overlap = Spec.define('Overlap', {
      state: { n: Schema.integer() },
      rules: ({ n }) => {
        let guard = n.eq(0);
        for (let i = 1; i <= 12; i++) {
          guard = Expr.and(guard, Expr.or(n.lte(i), n.gte(-i)));
        }
        return [Spec.init(n.eq(0)), Spec.action('Stay', { when: guard, updates: [Spec.set(n, n)] })];
      },
    });
    expect(await check(Overlap())).toMatchObject({ _tag: 'Passed', distinctStates: 1, generatedStates: 2 });
  });

  it('treats overflow as evaluation failure, not a finding', async () => {
    const Overflow = Spec.define('Overflow', {
      state: { n: Schema.integer() },
      rules: ({ n }) => [Spec.init(n.eq(2_147_483_647)), Spec.action('Overflow', { updates: [Spec.set(n, n.add(1))] })],
    });
    await expect(check(Overflow())).rejects.toMatchObject({
      _tag: 'CheckerError',
      message: expect.stringContaining('Overflow'),
    });
  });

  it('requires nonempty completion evidence even when a provider reports success', async () => {
    const model = await Spec.build(Retry(true));
    const completed = await referenceQuery(model, checker);
    if (completed._tag !== 'Completed') {
      throw new Error('Expected a completed reference search');
    }
    const interrupted = replay({ ...completed, _tag: 'Inconclusive', reason: 'timeout', initialStates: 0 });
    const timeout = await Spec.check(model, { checker: interrupted });
    expect(timeout).toMatchObject({ _tag: 'Inconclusive', reason: 'timeout', initialStates: 0 });
    for (const initialStates of [0, undefined, -1]) {
      await expect(Spec.check(model, { checker: replay({ ...completed, initialStates }) })).rejects.toMatchObject({
        _tag: initialStates === 0 ? 'InvalidModel' : 'CheckerError',
      });
    }
  });

  it('rejects malformed provider traces before assigning model types', async () => {
    const model = await Spec.build(Retry(false));
    const raw = await referenceQuery(model, checker);
    if (raw._tag !== 'ViolatedInvariant') {
      throw new Error('Expected a reference counterexample');
    }
    const [initial, next, ...rest] = raw.trace;
    if (!initial || !next) {
      throw new Error('Expected a transition');
    }
    for (const trace of [
      [],
      [{ ...initial, action: 'Commit' }, next, ...rest],
      [initial, { state: next.state }, ...rest],
      [initial, { ...next, action: 'Unknown' }, ...rest],
      [initial, { ...next, state: { ...next.state, phase: 'unknown' } }, ...rest],
    ]) {
      await expect(Spec.check(model, { checker: replay({ ...raw, trace }) })).rejects.toBeInstanceOf(Spec.CheckerError);
    }
  });

  it('checks shared predicates', async () => {
    expect(await check(Shared({ depth: 10, initial: 0, identical: false }))).toMatchObject({
      _tag: 'Passed',
      distinctStates: 1,
    });
  });

  it.each([
    [0, 'Passed'],
    [1, 'Violation'],
  ] as const)('checks repeated identical operands from n = %i', async (initial, verdict) => {
    const model = Shared({ depth: 32, initial, identical: true });
    expect(await check(model, { timeoutMs: 8000 })).toMatchObject({ _tag: verdict });
  });
});
