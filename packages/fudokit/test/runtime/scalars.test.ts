import { Effect, Schema } from 'effect';
import { expect, it } from 'vite-plus/test';

import { Expr, Spec } from '../../src/index.ts';
import { conformance } from './providers.ts';

conformance('scalar semantics', check => {
  it('checks integer and Boolean operators against concrete values across all input pairs', async () => {
    const Operators = Spec.define('Operators', Schema.Void, function* () {
      const a = yield* Spec.state('a', Schema.Int);
      const b = yield* Spec.state('b', Schema.Int);
      const p = yield* Spec.state('p', Schema.Boolean);
      const q = yield* Spec.state('q', Schema.Boolean);
      yield* Spec.init(Expr.inSet(a, Expr.range(-2, 2)));
      yield* Spec.init(Expr.inSet(b, Expr.range(-2, 2)));
      yield* Spec.init(Expr.inSet(p, [true, false]));
      yield* Spec.init(Expr.inSet(q, [true, false]));
      yield* Spec.action('Idle', { updates: [Spec.set(a, a)] });
      for (const x of [-2, -1, 0, 1, 2]) {
        for (const y of [-2, -1, 0, 1, 2]) {
          const pair = Expr.and(Expr.eq(a, x), Expr.eq(b, y));
          const results = [
            Expr.eq(Expr.add(a, b), x + y),
            Expr.eq(a.pipe(Expr.sub(b)), x - y),
            Expr.eq(Expr.mul(a, b), x * y),
            Expr.eq(Expr.lt(a, b), x < y),
            Expr.eq(Expr.lte(a, b), x <= y),
            Expr.eq(Expr.eq(a, b), x === y),
            Expr.eq(Expr.gt(a, b), x > y),
            Expr.eq(Expr.gte(a, b), x >= y),
          ];
          yield* Spec.invariant(
            `pair ${x} ${y}`,
            Expr.implies(
              pair,
              results.reduce((l, r) => Expr.and(l, r)),
            ),
          );
        }
      }
      for (const x of [true, false]) {
        for (const y of [true, false]) {
          const pair = Expr.and(Expr.eq(p, x), Expr.eq(q, y));
          const results = [
            Expr.eq(Expr.and(p, q), x && y),
            Expr.eq(Expr.or(p, q), x || y),
            Expr.eq(Expr.not(p), !x),
            Expr.eq(Expr.implies(p, q), !x || y),
          ];
          yield* Spec.invariant(
            `pair ${x} ${y}`,
            Expr.implies(
              pair,
              results.reduce((l, r) => Expr.and(l, r)),
            ),
          );
        }
      }
    });
    expect(await Effect.runPromise(check(Operators(undefined)))).toMatchObject({
      _tag: 'Passed',
      initialStates: 100,
    });
  });

  it('checks both signed endpoints without treating the integer range as a search space', async () => {
    const Bounds = Spec.define('Bounds', Schema.Void, function* () {
      const n = yield* Spec.state(
        'n',
        Schema.Int.check(Schema.isBetween({ minimum: -2_147_483_648, maximum: 2_147_483_647 })),
      );
      yield* Spec.init(Expr.inSet(n, [-2_147_483_648, 2_147_483_647]));
      yield* Spec.action('Stay', { updates: [Spec.set(n, n)] });
    });
    expect(await Effect.runPromise(check(Bounds()))).toMatchObject({
      _tag: 'Passed',
      initialStates: 2,
      distinctStates: 2,
    });
  });

  it('enumerates all account splits and rejects a completed empty search', async () => {
    const Accounts = Spec.define('Accounts', Schema.Int, function* (max) {
      const a = yield* Spec.state('a', Schema.Natural);
      const b = yield* Spec.state('b', Schema.Natural);
      if (max === 100) {
        yield* Spec.init(Expr.eq(b, Expr.sub(100, a)));
      } else {
        yield* Spec.init(Expr.eq(Expr.add(a, b), 100));
        yield* Spec.init(Expr.inSet(b, Expr.range(0, max === 40 ? 50 : max)));
      }
      yield* Spec.init(Expr.inSet(a, Expr.range(0, max)));
      yield* Spec.action('Idle', { updates: [Spec.set(a, a)] });
    });
    for (const max of [100, 60]) {
      expect(await Effect.runPromise(check(Accounts(max)))).toMatchObject({
        _tag: 'Passed',
        initialStates: max === 100 ? 101 : 21,
      });
    }
    for (const max of [40, -1]) {
      expect(await Effect.runPromise(Effect.flip(check(Accounts(max))))).toMatchObject({
        _tag: 'InvalidModel',
        path: 'init',
      });
    }
  });

  it.each([false, true])('preserves simultaneous writes and late state (reverse: %s)', async reverse => {
    const Transfer = Spec.define('Transfer', Schema.String, function* (mode) {
      const a = yield* Spec.state('a', Schema.Natural);
      const b = yield* Spec.state('b', Schema.Natural);
      yield* Spec.init(Expr.eq(a, 60));
      yield* Spec.init(Expr.eq(b, 40));
      const swap = [Spec.set(a, b), Spec.set(b, a)];
      if (mode === 'swap') {
        yield* Spec.action('Swap', { updates: reverse ? swap.reverse() : swap });
      } else if (mode === 'split') {
        yield* Spec.action('Debit', { updates: [Spec.set(a, Expr.sub(a, 10))] });
        yield* Spec.action('Credit', { updates: [Spec.set(b, Expr.add(b, 10))] });
      } else {
        const directions = [
          { from: a, to: b, name: 'Pay' },
          { from: b, to: a, name: 'Return' },
        ];
        for (const { from, to, name } of reverse ? directions.reverse() : directions) {
          const updates = [Spec.set(from, Expr.sub(from, 10)), Spec.set(to, Expr.add(to, 10))];
          yield* Spec.action(name, { when: Expr.gte(from, 10), updates: reverse ? updates.reverse() : updates });
        }
      }
      const flag = yield* Spec.state('constant', Schema.Boolean);
      yield* Spec.init(Expr.eq(flag, true));
      yield* Spec.invariant('Unchanged', flag);
      yield* Spec.invariant('Conservation', Expr.eq(Expr.add(a, b), 100));
    });
    expect(await Effect.runPromise(check(Transfer('swap')))).toMatchObject({ _tag: 'Passed', distinctStates: 2 });
    expect(await Effect.runPromise(check(Transfer('move')))).toMatchObject({
      _tag: 'Passed',
      distinctStates: 11,
      generatedStates: 21,
    });
    expect(await Effect.runPromise(check(Transfer('split')))).toMatchObject({
      _tag: 'Violation',
      property: 'Conservation',
      trace: [{ state: { a: 60, b: 40 } }, { action: 'Debit', state: { a: 50, b: 40 } }],
    });
  });

  it('does not filter negative computed values or hide deadlocks', async () => {
    const Debit = Spec.define('Debit', Schema.String, function* (mode) {
      const n = yield* Spec.state('n', Schema.Natural);
      yield* Spec.init(Expr.eq(n, mode === 'start' ? Expr.sub(0, 1) : 0));
      yield* Spec.action('Debit', {
        when: Expr.gte(n, mode === 'stuck' ? 1 : 0),
        updates: [Spec.set(n, Expr.sub(n, 1))],
      });
    });
    expect(await Effect.runPromise(check(Debit('start')))).toMatchObject({
      _tag: 'Violation',
      property: 'TypeOK',
      reason: 'schema',
      trace: [{ state: { n: -1 } }],
    });
    expect(await Effect.runPromise(check(Debit('step')))).toMatchObject({
      _tag: 'Violation',
      property: 'TypeOK',
      reason: 'schema',
      trace: [{ state: { n: 0 } }, { action: 'Debit', state: { n: -1 } }],
    });
    expect(await Effect.runPromise(check(Debit('stuck')))).toMatchObject({
      _tag: 'Deadlock',
      trace: [{ state: { n: 0 } }],
    });
  });
});
