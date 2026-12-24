import { expect, expectTypeOf, it } from 'vite-plus/test';

import { Expr, Schema, Spec } from '../../src/index.ts';
import { conformance } from '../support/providers.ts';

conformance('scalar semantics', check => {
  it('checks integer and Boolean operators against concrete values across all input pairs', async () => {
    const Operators = Spec.define('Operators', {
      state: { a: Schema.integer(), b: Schema.integer(), p: Schema.boolean(), q: Schema.boolean() },
      rules: ({ a, b, p, q }) => {
        const invariants = [];
        for (const x of [-2, -1, 0, 1, 2]) {
          for (const y of [-2, -1, 0, 1, 2]) {
            const pair = Expr.and(a.eq(x), b.eq(y));
            const results = Expr.and(
              a.add(b).eq(x + y),
              a.sub(b).eq(x - y),
              a.mul(b).eq(x * y),
              a.lt(b).eq(x < y),
              a.lte(b).eq(x <= y),
              a.eq(b).eq(x === y),
              a.gt(b).eq(x > y),
              a.gte(b).eq(x >= y),
            );
            invariants.push(Spec.invariant(`pair ${x} ${y}`, Expr.implies(pair, results)));
          }
        }
        for (const x of [true, false]) {
          for (const y of [true, false]) {
            const pair = Expr.and(p.eq(x), q.eq(y));
            const results = Expr.and(
              Expr.and(p, q).eq(x && y),
              Expr.or(p, q).eq(x || y),
              Expr.not(p).eq(!x),
              Expr.implies(p, q).eq(!x || y),
            );
            invariants.push(Spec.invariant(`pair ${x} ${y}`, Expr.implies(pair, results)));
          }
        }
        return [
          Spec.init(a.inSet(Expr.range(-2, 2))),
          Spec.init(b.inSet(Expr.range(-2, 2))),
          Spec.init(p.inSet([true, false])),
          Spec.init(q.inSet([true, false])),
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
        Spec.init(n.inSet([-2_147_483_648, 2_147_483_647])),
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
          ? [Spec.init(b.eq(Expr.value(100).sub(a)))]
          : [Spec.init(a.add(b).eq(100)), Spec.init(b.inSet(Expr.range(0, max === 40 ? 50 : max)))]),
        Spec.init(a.inSet(Expr.range(0, max))),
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
            Spec.action('Debit', { updates: [Spec.set(a, a.sub(10))] }),
            Spec.action('Credit', { updates: [Spec.set(b, b.add(10))] }),
          );
        } else {
          const directions = [
            { from: a, to: b, name: 'Pay' },
            { from: b, to: a, name: 'Return' },
          ];
          for (const { from, to, name } of reverse ? directions.reverse() : directions) {
            const updates = [Spec.set(from, from.sub(10)), Spec.set(to, to.add(10))];
            actions.push(Spec.action(name, { when: from.gte(10), updates: reverse ? updates.reverse() : updates }));
          }
        }
        return [
          Spec.init(a.eq(60)),
          Spec.init(b.eq(40)),
          ...actions,
          Spec.init(constant.eq(true)),
          Spec.invariant('Unchanged', constant),
          Spec.invariant('Conservation', a.add(b).eq(100)),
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
        Spec.init(n.eq(mode === 'start' ? Expr.value(0).sub(1) : 0)),
        Spec.action('Debit', {
          when: n.gte(mode === 'stuck' ? 1 : 0),
          updates: [Spec.set(n, n.sub(1))],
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
