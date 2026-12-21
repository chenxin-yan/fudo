import { expect, it } from 'vite-plus/test';

import { Expr, Schema, Spec } from '../../src/index.ts';
import { modelOf } from '../../src/model/builder.ts';
import { planTlaInit } from '../../src/model/init.ts';
import { declarations } from '../../src/model/nodes.ts';

async function dataOf(instance: Spec.Instance) {
  return modelOf(await Spec.build(instance))[declarations];
}

it.each([true, false])('orders only the TLA+ plan (dependent condition first: %s)', async dependentFirst => {
  const Accounts = Spec.define('Accounts', {
    state: { a: Schema.natural(), b: Schema.natural() },
    rules: ({ a, b }) => {
      const split = Expr.eq(Expr.sub(100, a), b);
      const choice = Expr.inSet(a, Expr.range(0, 100));
      return [
        Spec.init(Expr.eq(Expr.add(a, b), 100)),
        Spec.init(dependentFirst ? split : choice),
        Spec.init(dependentFirst ? choice : split),
      ];
    },
  });
  const {
    states: [a, b],
    init,
  } = await dataOf(Accounts());
  const total = { _tag: 'Eq', left: { _tag: 'Add', left: a, right: b }, right: 100 };
  const remainder = { _tag: 'Sub', left: 100, right: a };
  const split = { _tag: 'Eq', left: remainder, right: b };
  const choice = { _tag: 'InSet', operand: a, set: { _tag: 'Range', from: 0, to: 100 } };
  expect(planTlaInit(init)).toEqual([choice, { _tag: 'Eq', left: b, right: remainder }, total]);
  expect(Object.isFrozen(init)).toBe(true);
  expect(init).toEqual(dependentFirst ? [total, split, choice] : [total, choice, split]);
});

it('keeps repeated and contradictory conditions for the checker to establish an empty start', async () => {
  const Conflict = Spec.define('Conflict', {
    state: { n: Schema.natural() },
    rules: ({ n }) => {
      const zero = Expr.eq(n, 0);
      return [Spec.init(zero), Spec.init(zero), Spec.init(Expr.eq(n, 1))];
    },
  });
  const { init } = await dataOf(Conflict());
  expect(init).toMatchObject([{ right: 0 }, { right: 0 }, { right: 1 }]);
  expect(planTlaInit(init)).toEqual(init);
});

it('rejects a state without an explicit finite choice even when the schema is finite', async () => {
  const Missing = Spec.define('Missing', { state: { flag: Schema.boolean() }, rules: () => [] });
  await expect(Spec.build(Missing())).rejects.toMatchObject({
    path: 'states.flag',
    message: expect.stringContaining('finite initial choice'),
  });
});

it('does not infer initial choices from schemas, inequalities or cycles', async () => {
  const Cycle = Spec.define('Cycle', {
    state: { a: Schema.natural(), b: Schema.natural() },
    rules: ({ a, b }) => [Spec.init(Expr.gte(a, 0)), Spec.init(Expr.eq(a, b)), Spec.init(Expr.eq(b, a))],
  });
  await expect(Spec.build(Cycle())).rejects.toMatchObject({
    path: 'states.a',
    message: expect.stringContaining('a, b'),
  });
});

it.each([
  Schema.struct({ count: Schema.natural() }),
  { '~standard': { version: 1, vendor: 'transform', validate: (value: unknown) => ({ value: Number(value) }) } },
  {
    '~standard': {
      version: 1,
      vendor: 'refinement',
      validate: (value: unknown) => (value === 'A' ? { issues: [{ message: 'Ambiguous' }] } : { value }),
    },
  },
])('rejects concrete-only validators passed as symbolic domains from JavaScript', async schema => {
  const state = { balance: Schema.natural() };
  Object.assign(state, { balance: schema });
  const Bad = Spec.define('Bad', { state, rules: ({ balance }) => [Spec.init(Expr.eq(balance, 0))] });
  await expect(Spec.build(Bad())).rejects.toMatchObject({ _tag: 'InvalidModel', path: 'states.balance' });
});

it('accepts both signed 32-bit endpoints as schema bounds and choices without narrowing them', async () => {
  const Limits = Spec.define('Limits', {
    state: { n: Schema.integer({ min: -2_147_483_648, max: 2_147_483_647 }) },
    rules: ({ n }) => [Spec.init(Expr.inSet(n, [-2_147_483_648, 2_147_483_647]))],
  });
  const { states, init } = await dataOf(Limits());
  expect(states[0]?.domain).toEqual({
    _tag: 'Integer',
    bounds: [
      { op: '>=', value: -2_147_483_648 },
      { op: '<=', value: 2_147_483_647 },
    ],
  });
  expect(init).toMatchObject([{ set: { values: [-2_147_483_648, 2_147_483_647] } }]);
});

it.each([-2_147_483_649, 2_147_483_648])(
  'rejects %i as a domain or expression literal at its author path',
  async value => {
    for (const n of [Schema.integer({ max: value }), Schema.literals(value)]) {
      const Limits = Spec.define('Limits', { state: { n }, rules: () => [] });
      await expect(Spec.build(Limits())).rejects.toMatchObject({
        path: 'states.n',
        message: expect.stringContaining('signed 32-bit'),
      });
    }
    const Literal = Spec.define('Literal', {
      state: { n: Schema.integer() },
      rules: ({ n }) => [Spec.init(Expr.eq(n, Expr.add(value, 0)))],
    });
    await expect(Spec.build(Literal())).rejects.toMatchObject({
      path: 'init[0].right.left',
      message: expect.stringContaining('signed 32-bit'),
    });
  },
);

it('leaves a computed negative natural and arithmetic overflow for the checker', async () => {
  const Computed = Spec.define('Computed', {
    state: { n: Schema.natural(), other: Schema.integer() },
    rules: ({ n, other }) => [
      Spec.init(Expr.eq(n, Expr.sub(0, 1))),
      Spec.init(Expr.eq(other, Expr.add(2_147_483_647, 1))),
    ],
  });
  const { init } = await dataOf(Computed());
  expect(planTlaInit(init)).toMatchObject([
    { left: { name: 'n' }, right: { _tag: 'Sub', left: 0, right: 1 } },
    { left: { name: 'other' }, right: { _tag: 'Add', left: 2_147_483_647, right: 1 } },
  ]);
});

it('validates concrete initial values and updates but preserves computed writes', async () => {
  const Balance = Spec.define('Balance', {
    input: Schema.literals('init', 'write', 'computed'),
    state: { n: Schema.integer({ min: 0, max: 10 }) },
    rules: ({ n }, scenario) => [
      Spec.init(Expr.eq(n, scenario === 'init' ? 11 : 0)),
      Spec.action('Debit', { updates: [Spec.set(n, scenario === 'write' ? -1 : Expr.sub(n, 1))] }),
    ],
  });
  await expect(Spec.build(Balance('init'))).rejects.toMatchObject({ path: 'states.n.init' });
  await expect(Spec.build(Balance('write'))).rejects.toMatchObject({ path: 'actions.Debit.updates[0].value' });
  expect((await dataOf(Balance('computed'))).actions).toHaveLength(1);
});

it.each([0, 10])('rejects %i outside grouped numeric bounds with piped choices', async value => {
  const Build = Spec.define('Build', {
    state: { n: Schema.integer({ min: 1, max: 9 }) },
    rules: ({ n }) => [Spec.init(n.pipe(Expr.inSet([1, 9]))), Spec.action('Step', { updates: [Spec.set(n, value)] })],
  });
  await expect(Spec.build(Build())).rejects.toMatchObject({ path: 'actions.Step.updates[0].value' });
});

it('checks nonempty literal ranges, including holes in a literal domain', async () => {
  for (const sparse of [true, false]) {
    const Range = Spec.define('Range', {
      state: { n: sparse ? Schema.literals(0, 2) : Schema.natural() },
      rules: ({ n }) => [Spec.init(Expr.inSet(n, Expr.range(sparse ? 0 : -1, 2)))],
    });
    await expect(Spec.build(Range())).rejects.toMatchObject({ path: 'states.n.init' });
  }
});

it('visits shared conjunctions and dependent range bounds without expanding the graph', async () => {
  const Shared = Spec.define('Shared', {
    state: { n: Schema.literals(0, 1, 2), other: Schema.integer() },
    rules: ({ n, other }) => {
      let choice = Expr.inSet(n, Expr.range(0, 2));
      let end = Expr.add(n, 0);
      for (let i = 0; i < 10_000; i++) {
        choice = Expr.and(choice, choice);
        end = Expr.add(end, 0);
      }
      return [Spec.init(Expr.inSet(other, Expr.range(0, end))), Spec.init(choice)];
    },
  });
  const { init } = await dataOf(Shared());
  expect(init).toMatchObject([{ _tag: 'InSet' }, { _tag: 'And' }]);
  expect(planTlaInit(init)).toMatchObject([
    { _tag: 'InSet', operand: { name: 'n' } },
    { _tag: 'InSet', operand: { name: 'other' } },
  ]);
});
