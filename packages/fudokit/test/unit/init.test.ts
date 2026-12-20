import { Effect, Schema } from 'effect';
import { expect, it } from 'vite-plus/test';

import { Expr, Spec } from '../../src/index.ts';
import { declarations } from '../../src/internal/model.ts';

it('binds finite sources before dependent equalities and residual conditions', () => {
  const Accounts = Spec.define('Accounts', Schema.Void, function* () {
    const a = yield* Spec.state('a', Schema.Natural);
    const b = yield* Spec.state('b', Schema.Natural);
    yield* Spec.init(Expr.eq(Expr.add(a, b), 100));
    yield* Spec.init(Expr.eq(b, Expr.sub(100, a)));
    yield* Spec.init(Expr.inSet(a, Expr.range(0, 100)));
  });
  const init = Effect.runSync(Accounts(undefined))[declarations].init;
  expect(init).toMatchObject([
    { _tag: 'InSet', operand: { name: 'a' } },
    { _tag: 'Eq', left: { name: 'b' } },
    { _tag: 'Eq', left: { _tag: 'Add' } },
  ]);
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
])('rejects unsupported symbolic domains at the field', schema => {
  const Bad = Spec.define('Bad', Schema.Void, function* () {
    yield* Spec.state('balance', schema);
  });
  expect(Effect.runSync(Effect.flip(Bad(undefined)))).toMatchObject({
    path: 'states.balance',
    message: expect.stringMatching(/Unsupported|32-bit/),
  });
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

it('retains both bounds of grouped numeric filters and supports piped finite choices', () => {
  const Build = Spec.define('Build', Schema.Void, function* () {
    const n = yield* Spec.state('n', Schema.Int.check(Schema.isGreaterThan(0).and(Schema.isLessThan(10))));
    yield* Spec.init(n.pipe(Expr.inSet([1, 9])));
    yield* Spec.action('Step', { updates: [Spec.set(n, 10)] });
  });
  expect(Effect.runSync(Effect.flip(Build(undefined)))).toMatchObject({ path: 'actions.Step.updates[0].value' });
});
