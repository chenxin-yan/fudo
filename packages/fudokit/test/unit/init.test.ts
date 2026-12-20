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
  expect(Effect.runSync(Shared(undefined))[declarations].init).toMatchObject([
    { _tag: 'InSet', operand: { name: 'n' } },
    { _tag: 'InSet', operand: { name: 'other' } },
  ]);
});
