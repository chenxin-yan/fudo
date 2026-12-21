import { expect, expectTypeOf, it } from 'vite-plus/test';

import { Expr, Schema, Spec } from '../../src/index.ts';
import { conformance } from './providers.ts';

conformance('scalar semantics', check => {
  it('checks integer and Boolean operators against concrete values across all input pairs', async () => {
    const Operators = Spec.define('Operators', {
      state: { a: Schema.integer(), b: Schema.integer(), p: Schema.boolean(), q: Schema.boolean() },
      rules: ({ a, b, p, q }) => {
        const invariants = [];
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
            invariants.push(
              Spec.invariant(
                `pair ${x} ${y}`,
                Expr.implies(
                  pair,
                  results.reduce((l, r) => Expr.and(l, r)),
                ),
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
            invariants.push(
              Spec.invariant(
                `pair ${x} ${y}`,
                Expr.implies(
                  pair,
                  results.reduce((l, r) => Expr.and(l, r)),
                ),
              ),
            );
          }
        }
        return [
          Spec.init(Expr.inSet(a, Expr.range(-2, 2))),
          Spec.init(Expr.inSet(b, Expr.range(-2, 2))),
          Spec.init(Expr.inSet(p, [true, false])),
          Spec.init(Expr.inSet(q, [true, false])),
          Spec.action('Idle', { updates: [Spec.set(a, a)] }),
          ...invariants,
        ];
      },
    });
    expect(await check(Operators())).toMatchObject({
      _tag: 'Passed',
      initialStates: 100,
    });
  });

  it('checks both signed endpoints without treating the integer range as a search space', async () => {
    const Bounds = Spec.define('Bounds', {
      state: { n: Schema.integer({ min: -2_147_483_648, max: 2_147_483_647 }) },
      rules: ({ n }) => [
        Spec.init(Expr.inSet(n, [-2_147_483_648, 2_147_483_647])),
        Spec.action('Stay', { updates: [Spec.set(n, n)] }),
      ],
    });
    expect(await check(Bounds())).toMatchObject({
      _tag: 'Passed',
      initialStates: 2,
      distinctStates: 2,
    });
  });

  it('enumerates all account splits and rejects a completed empty search', async () => {
    const Accounts = Spec.define('Accounts', {
      input: Schema.integer(),
      state: { a: Schema.natural(), b: Schema.natural() },
      rules: ({ a, b }, max) => [
        ...(max === 100
          ? [Spec.init(Expr.eq(b, Expr.sub(100, a)))]
          : [Spec.init(Expr.eq(Expr.add(a, b), 100)), Spec.init(Expr.inSet(b, Expr.range(0, max === 40 ? 50 : max)))]),
        Spec.init(Expr.inSet(a, Expr.range(0, max))),
        Spec.action('Idle', { updates: [Spec.set(a, a)] }),
      ],
    });
    for (const max of [100, 60]) {
      expect(await check(Accounts(max))).toMatchObject({
        _tag: 'Passed',
        initialStates: max === 100 ? 101 : 21,
      });
    }
    for (const max of [40, -1]) {
      await expect(check(Accounts(max))).rejects.toMatchObject({
        _tag: 'InvalidModel',
        path: 'init',
      });
    }
  });

  it.each([false, true])('preserves simultaneous writes and omitted state (reverse: %s)', async reverse => {
    const Transfer = Spec.define('Transfer', {
      input: Schema.literals('swap', 'split', 'move'),
      state: { a: Schema.natural(), b: Schema.natural(), constant: Schema.boolean() },
      rules: ({ a, b, constant }, mode) => {
        const actions = [];
        if (mode === 'swap') {
          const swap = [Spec.set(a, b), Spec.set(b, a)];
          actions.push(Spec.action('Swap', { updates: reverse ? swap.reverse() : swap }));
        } else if (mode === 'split') {
          actions.push(
            Spec.action('Debit', { updates: [Spec.set(a, Expr.sub(a, 10))] }),
            Spec.action('Credit', { updates: [Spec.set(b, Expr.add(b, 10))] }),
          );
        } else {
          const directions = [
            { from: a, to: b, name: 'Pay' },
            { from: b, to: a, name: 'Return' },
          ];
          for (const { from, to, name } of reverse ? directions.reverse() : directions) {
            const updates = [Spec.set(from, Expr.sub(from, 10)), Spec.set(to, Expr.add(to, 10))];
            actions.push(
              Spec.action(name, { when: Expr.gte(from, 10), updates: reverse ? updates.reverse() : updates }),
            );
          }
        }
        return [
          Spec.init(Expr.eq(a, 60)),
          Spec.init(Expr.eq(b, 40)),
          ...actions,
          Spec.init(Expr.eq(constant, true)),
          Spec.invariant('Unchanged', constant),
          Spec.invariant('Conservation', Expr.eq(Expr.add(a, b), 100)),
        ];
      },
    });
    expect(await check(Transfer('swap'))).toMatchObject({ _tag: 'Passed', distinctStates: 2 });
    expect(await check(Transfer('move'))).toMatchObject({
      _tag: 'Passed',
      distinctStates: 11,
      generatedStates: 21,
    });
    expect(await check(Transfer('split'))).toMatchObject({
      _tag: 'Violation',
      property: 'Conservation',
      trace: [{ state: { a: 60, b: 40 } }, { action: 'Debit', state: { a: 50, b: 40 } }],
    });
  });

  it('does not filter negative computed values or hide deadlocks', async () => {
    const Debit = Spec.define('Debit', {
      input: Schema.literals('start', 'step', 'stuck'),
      state: { n: Schema.natural() },
      rules: ({ n }, mode) => [
        Spec.init(Expr.eq(n, mode === 'start' ? Expr.sub(0, 1) : 0)),
        Spec.action('Debit', {
          when: Expr.gte(n, mode === 'stuck' ? 1 : 0),
          updates: [Spec.set(n, Expr.sub(n, 1))],
        }),
      ],
    });
    const start = await check(Debit('start'));
    if (start._tag !== 'Violation' || start.reason !== 'schema') {
      throw new Error('Expected a schema violation');
    }
    expectTypeOf(start.trace[0].state.n).toEqualTypeOf<number | boolean | string>();
    expect(start).toMatchObject({
      _tag: 'Violation',
      property: 'TypeOK',
      reason: 'schema',
      trace: [{ state: { n: -1 } }],
    });
    expect(await check(Debit('step'))).toMatchObject({
      _tag: 'Violation',
      property: 'TypeOK',
      reason: 'schema',
      trace: [{ state: { n: 0 } }, { action: 'Debit', state: { n: -1 } }],
    });
    expect(await check(Debit('stuck'))).toMatchObject({
      _tag: 'Deadlock',
      trace: [{ state: { n: 0 } }],
    });
  });
});
