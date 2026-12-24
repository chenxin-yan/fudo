import { expect, it } from 'vite-plus/test';

import { Expr, Schema, Spec } from '../../src/index.ts';
import { conformance } from '../support/providers.ts';

const Entry = Spec.fragment({
  state: { count: Schema.natural() },
  rules: ({ count }) => [Spec.init(count.eq(0))],
  expose: ({ count }) => ({
    total: Spec.read(count),
    add: () => Spec.set(count, count.add(1)),
  }),
});

const Payment = Spec.define('Payment', {
  input: Schema.literals('split', 'atomic'),
  state: {},
  parts: () => ({ ledger: Entry, receipts: Entry }),
  rules: (_, mode, { ledger, receipts }) => {
    const start = ledger.total.eq(0);
    const complete = receipts.total.eq(1);
    return [
      Spec.action('Commit', {
        when: start,
        updates: mode === 'atomic' ? [ledger.add(), receipts.add()] : [ledger.add()],
      }),
      ...(mode === 'split'
        ? [
            Spec.action('Save', {
              when: Expr.and(Expr.not(start), Expr.not(complete)),
              updates: [receipts.add()],
            }),
          ]
        : []),
      Spec.invariant('Recorded', ledger.total.eq(receipts.total)),
      Spec.terminal(complete),
    ];
  },
});

conformance('fragment ownership', check => {
  it('combines updates from private fragments without an observable half-commit', async () => {
    expect(await check(Payment('atomic'))).toMatchObject({ _tag: 'Passed', distinctStates: 2 });
    expect(await check(Payment('split'))).toMatchObject({
      _tag: 'Violation',
      property: 'Recorded',
      trace: [
        { state: { ledger: { count: 0 }, receipts: { count: 0 } } },
        { action: 'Commit', state: { ledger: { count: 1 }, receipts: { count: 0 } } },
      ],
    });
  });
});
