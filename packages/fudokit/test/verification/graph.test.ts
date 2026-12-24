import { expect, it } from 'vite-plus/test';

import { Schema, Spec } from '../../src/index.ts';
import { conformance } from '../support/providers.ts';

const Wallet = Spec.fragment({
  state: { balance: Schema.natural() },
  rules: ({ balance }) => [
    Spec.init(balance.eq(6)),
    Spec.action('PayThree', { when: balance.gte(3), updates: [Spec.set(balance, balance.sub(3))] }),
    Spec.action('PayFour', { when: balance.gte(4), updates: [Spec.set(balance, balance.sub(4))] }),
  ],
  expose: ({ balance }) => ({ balance: Spec.read(balance) }),
});

const Purchases = Spec.define('Purchases', {
  state: {},
  parts: () => ({ wallet: Wallet }),
  rules: (_state, _input, { wallet }) => [
    Spec.terminal(wallet.balance.lt(3)),
    Spec.reachable('Three', wallet.balance.eq(3)),
    Spec.reachable('Two', wallet.balance.eq(2)),
    Spec.reachable('Empty', wallet.balance.eq(0)),
  ],
});

conformance('reachable graph', check => {
  it('preserves every state and labeled transition of a branching wallet', async () => {
    const report = await check(Purchases());
    // One initial state, three payment edges and one terminal self-loop at each leaf.
    expect(report.safety).toMatchObject({ _tag: 'Passed', initialStates: 1, distinctStates: 4, generatedStates: 6 });

    // Each noninitial state has a unique incoming payment, so witnesses cover every payment edge.
    const start = { state: { wallet: { balance: 6 } } };
    const three = { action: 'wallet.PayThree', state: { wallet: { balance: 3 } } };
    const two = { action: 'wallet.PayFour', state: { wallet: { balance: 2 } } };
    const empty = { action: 'wallet.PayThree', state: { wallet: { balance: 0 } } };
    expect(report.reachability).toMatchObject([
      { name: 'Three', _tag: 'Reached', witness: [start, three] },
      { name: 'Two', _tag: 'Reached', witness: [start, two] },
      { name: 'Empty', _tag: 'Reached', witness: [start, three, empty] },
    ]);
  });
});
