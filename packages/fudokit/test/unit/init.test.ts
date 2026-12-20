import { Effect, Schema } from 'effect';
import { expect, it } from 'vite-plus/test';

import { Expr, Spec } from '../../src/index.ts';
import { planTlaInit } from '../../src/internal/init.ts';
import { declarations } from '../../src/internal/model.ts';

it.each([true, false])('orders only the TLA+ plan (dependent condition first: %s)', dependentFirst => {
  const Accounts = Spec.define('Accounts', Schema.Void, function* () {
    const a = yield* Spec.state('a', Schema.Natural);
    const b = yield* Spec.state('b', Schema.Natural);
    const split = Expr.eq(Expr.sub(100, a), b);
    const choice = Expr.inSet(a, Expr.range(0, 100));
    yield* Spec.init(Expr.eq(Expr.add(a, b), 100));
    yield* Spec.init(dependentFirst ? split : choice);
    yield* Spec.init(dependentFirst ? choice : split);
  });
  const {
    states: [a, b],
    init,
  } = Effect.runSync(Accounts(undefined))[declarations];
  const total = { _tag: 'Eq', left: { _tag: 'Add', left: a, right: b }, right: 100 };
  const remainder = { _tag: 'Sub', left: 100, right: a };
  const split = { _tag: 'Eq', left: remainder, right: b };
  const choice = { _tag: 'InSet', operand: a, set: { _tag: 'Range', from: 0, to: 100 } };
  expect(planTlaInit(init)).toEqual([choice, { _tag: 'Eq', left: b, right: remainder }, total]);
  expect(Object.isFrozen(init)).toBe(true);
  expect(init).toEqual(dependentFirst ? [total, split, choice] : [total, choice, split]);
});

it('keeps repeated and contradictory conditions for the checker to establish an empty start', () => {
  const Conflict = Spec.define('Conflict', Schema.Void, function* () {
    const n = yield* Spec.state('n', Schema.Natural);
    const zero = Expr.eq(n, 0);
    yield* Spec.init(zero);
    yield* Spec.init(zero);
    yield* Spec.init(Expr.eq(n, 1));
  });
  const { init } = Effect.runSync(Conflict(undefined))[declarations];
  expect(init).toMatchObject([{ right: 0 }, { right: 0 }, { right: 1 }]);
  expect(planTlaInit(init)).toEqual(init);
});

it('rejects a state without an explicit finite choice even when the schema is finite', () => {
  const Missing = Spec.define('Missing', Schema.Void, function* () {
    yield* Spec.state('flag', Schema.Boolean);
  });
  expect(Effect.runSync(Effect.flip(Missing(undefined)))).toMatchObject({
    path: 'states.flag',
    message: expect.stringContaining('finite initial choice'),
  });
});

it('does not infer initial choices from schemas, inequalities or cycles', () => {
  const Cycle = Spec.define('Cycle', Schema.Void, function* () {
    const a = yield* Spec.state('a', Schema.Natural);
    const b = yield* Spec.state('b', Schema.Natural);
    yield* Spec.init(Expr.gte(a, 0));
    yield* Spec.init(Expr.eq(a, b));
    yield* Spec.init(Expr.eq(b, a));
  });
  expect(Effect.runSync(Effect.flip(Cycle(undefined)))).toMatchObject({
    path: 'states.a',
    message: expect.stringContaining('a, b'),
  });
});

it.each([
  Schema.Natural.check(Schema.makeFilter(n => n >= 0)),
  Schema.NumberFromString,
  Schema.Number,
  Schema.Literal(2_147_483_648),
  Schema.Literal(-2_147_483_649),
])('rejects unsupported symbolic domains at the field', schema => {
  const Bad = Spec.define('Bad', Schema.Void, function* () {
    yield* Spec.state('balance', schema);
  });
  expect(Effect.runSync(Effect.flip(Bad(undefined)))).toMatchObject({
    path: 'states.balance',
    message: expect.stringMatching(/Unsupported|32-bit/),
  });
});

it('accepts both signed 32-bit endpoints as schema bounds and choices without narrowing them', () => {
  const Limits = Spec.define('Limits', Schema.Void, function* () {
    const n = yield* Spec.state(
      'n',
      Schema.Int.check(Schema.isBetween({ minimum: -2_147_483_648, maximum: 2_147_483_647 })),
    );
    yield* Spec.init(Expr.inSet(n, [-2_147_483_648, 2_147_483_647]));
  });
  const { states, init } = Effect.runSync(Limits(undefined))[declarations];
  expect(states[0]?.domain).toEqual({
    _tag: 'Integer',
    bounds: [
      { op: '>=', value: -2_147_483_648 },
      { op: '<=', value: 2_147_483_647 },
    ],
  });
  expect(init).toMatchObject([{ set: { values: [-2_147_483_648, 2_147_483_647] } }]);
});

it.each([-2_147_483_649, 2_147_483_648])('rejects %i as a bound or expression literal at its author path', value => {
  const Limits = Spec.define('Limits', Schema.Boolean, function* (bound) {
    const n = yield* Spec.state('n', bound ? Schema.Int.check(Schema.isLessThan(value)) : Schema.Int);
    yield* Spec.init(Expr.eq(n, Expr.add(value, 0)));
  });
  for (const bound of [true, false]) {
    expect(Effect.runSync(Effect.flip(Limits(bound)))).toMatchObject({
      path: bound ? 'states.n' : 'init[0].right.left',
      message: expect.stringContaining('signed 32-bit'),
    });
  }
});

it('leaves a computed negative natural and arithmetic overflow for the checker', () => {
  const Computed = Spec.define('Computed', Schema.Void, function* () {
    const n = yield* Spec.state('n', Schema.Natural);
    const other = yield* Spec.state('other', Schema.Int);
    yield* Spec.init(Expr.eq(n, Expr.sub(0, 1)));
    yield* Spec.init(Expr.eq(other, Expr.add(2_147_483_647, 1)));
  });
  const { init } = Effect.runSync(Computed(undefined))[declarations];
  expect(planTlaInit(init)).toMatchObject([
    { left: { name: 'n' }, right: { _tag: 'Sub', left: 0, right: 1 } },
    { left: { name: 'other' }, right: { _tag: 'Add', left: 2_147_483_647, right: 1 } },
  ]);
});

it('validates concrete initial values and updates but preserves computed writes', () => {
  const Balance = Spec.define('Balance', Schema.String, function* (scenario) {
    const n = yield* Spec.state('n', Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10 })));
    yield* Spec.init(Expr.eq(n, scenario === 'init' ? 11 : 0));
    yield* Spec.action('Debit', { updates: [Spec.set(n, scenario === 'write' ? -1 : Expr.sub(n, 1))] });
  });
  expect(Effect.runSync(Effect.flip(Balance('init')))).toMatchObject({ path: 'states.n.init' });
  expect(Effect.runSync(Effect.flip(Balance('write')))).toMatchObject({ path: 'actions.Debit.updates[0].value' });
  expect(Effect.runSync(Balance('computed'))[declarations].actions).toHaveLength(1);
});

it.each([0, 10])('rejects %i outside grouped numeric bounds with piped choices', value => {
  const Build = Spec.define('Build', Schema.Void, function* () {
    const n = yield* Spec.state('n', Schema.Int.check(Schema.isGreaterThan(0).and(Schema.isLessThan(10))));
    yield* Spec.init(n.pipe(Expr.inSet([1, 9])));
    yield* Spec.action('Step', { updates: [Spec.set(n, value)] });
  });
  expect(Effect.runSync(Effect.flip(Build(undefined)))).toMatchObject({ path: 'actions.Step.updates[0].value' });
});

it('checks nonempty literal ranges, including holes in a literal domain', () => {
  const Build = Spec.define('Range', Schema.Boolean, function* (sparse) {
    const n = yield* Spec.state('n', sparse ? Schema.Literals([0, 2]) : Schema.Natural);
    yield* Spec.init(Expr.inSet(n, Expr.range(sparse ? 0 : -1, 2)));
  });
  for (const sparse of [true, false]) {
    expect(Effect.runSync(Effect.flip(Build(sparse)))).toMatchObject({ path: 'states.n.init' });
  }
});

it('does not silently turn an overlapping oneOf into anyOf', () => {
  const exclusive = Schema.Union([Schema.Literal('A'), Schema.Literal('A'), Schema.Literal('B')], { mode: 'oneOf' });
  const Build = Spec.define('Exclusive', Schema.Void, function* () {
    const s = yield* Spec.state('s', exclusive);
    yield* Spec.init(Expr.eq(s, 'A'));
  });
  expect(Effect.runSync(Effect.flip(Build(undefined)))).toMatchObject({ path: 'states.s' });
});

it('visits shared conjunctions and dependent range bounds without expanding the graph', () => {
  const Shared = Spec.define('Shared', Schema.Void, function* () {
    const n = yield* Spec.state('n', Schema.Literals([0, 1, 2]));
    const other = yield* Spec.state('other', Schema.Int);
    let choice = Expr.inSet(n, Expr.range(0, 2));
    let end = Expr.add(n, 0);
    for (let i = 0; i < 10_000; i++) {
      choice = Expr.and(choice, choice);
      end = Expr.add(end, 0);
    }
    yield* Spec.init(Expr.inSet(other, Expr.range(0, end)));
    yield* Spec.init(choice);
  });
  const { init } = Effect.runSync(Shared(undefined))[declarations];
  expect(init).toMatchObject([{ _tag: 'InSet' }, { _tag: 'And' }]);
  expect(planTlaInit(init)).toMatchObject([
    { _tag: 'InSet', operand: { name: 'n' } },
    { _tag: 'InSet', operand: { name: 'other' } },
  ]);
});
