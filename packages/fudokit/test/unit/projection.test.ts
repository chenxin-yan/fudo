import { expect, expectTypeOf, it } from 'vite-plus/test';

import { Expr, Schema, Spec } from '../../src/index.ts';

const Replica = Spec.fragment({
  state: { active: Schema.boolean() },
  rules: ({ active }) => [
    Spec.init(Expr.eq(active, true)),
    Spec.action('Reset', { updates: [Spec.set(active, false)] }),
  ],
});
const Payment = Spec.define('Payment', {
  input: Schema.natural(),
  state: { pending: Schema.boolean() },
  parts: count => ({ replicas: Spec.each(count, Replica) }),
  rules: ({ pending }, count) => [
    Spec.init(Expr.eq(pending, false)),
    Spec.action('Pay', { updates: [Spec.set(pending, true)] }),
    Spec.action('Interrupted', { updates: [Spec.set(pending, false)] }),
    Spec.action('LostReply', { updates: [Spec.set(pending, false)] }),
    Spec.action('Respond', { updates: [Spec.set(pending, false)] }),
    Spec.action(`Flush${count}` as const, { updates: [Spec.set(pending, false)] }),
  ],
});

const client = {
  commands: ['Pay'],
  observations: ['pending'],
  outcomes: { Pay: ['Interrupted', 'LostReply', 'Respond'] },
  hidden: ['replicas[0].Reset'],
  excluded: ['Flush1'],
  observeAt: 'outcome',
} as const;

it('checks scoped membership against each concrete snapshot, not the static name pattern', async () => {
  const projection = Spec.project(Payment, client);
  const built = await Spec.build(Payment(1));
  const bound = await projection.bind(built);
  expect(bound.fields.get('pending')?.name).toBe('pending');
  expect(bound.outcomes).toEqual(client.outcomes);
  expect(bound.hidden).toEqual(['replicas[0].Reset']);
  await expect(bound.decodeCommand({ name: 'replicas[0].Reset' })).rejects.toThrow('Unknown command');
  await expect(projection.bind(Payment(2))).rejects.toThrow('Flush1');
  const incomplete = Spec.project(Payment, { ...client, excluded: ['Flush2'] });
  await expect(incomplete.bind(Payment(2))).rejects.toThrow('replicas[1].Reset');
  const stale = Spec.project(Payment, { ...client, hidden: ['replicas[1].Reset'] });
  await expect(stale.bind(built)).rejects.toThrow('replicas[1].Reset');
  // @ts-expect-error A private transition is not a command.
  const privateAction = Spec.project(Payment, { ...client, commands: ['replicas[0].Reset'] });
  await expect(privateAction.bind(built)).rejects.toThrow('replicas[0].Reset');
  const Pay = [...client.outcomes.Pay, 'replicas[0].Reset'] as const;
  // @ts-expect-error Private work can only be hidden or excluded.
  const privateReply = Spec.project(Payment, { ...client, outcomes: { Pay } });
  await expect(privateReply.bind(built)).rejects.toThrow('replicas[0].Reset');
  const mixed = (key: string) => {
    const outcomes = { Pay, [key]: 'atomic' } as const;
    // @ts-expect-error A computed key does not make private completions valid.
    return Spec.project(Payment, { ...client, commands: ['Pay', 'Flush1'], outcomes, excluded: [] });
  };
  await expect(mixed('Flush1').bind(built)).rejects.toThrow('replicas[0].Reset');
});

it('allows a different participant to drive a computed root action only when present', async () => {
  const operator = (count: number) => {
    const command = `Flush${count}` as const;
    return Spec.project(Payment, {
      commands: [command],
      observations: ['pending'],
      outcomes: { [command]: 'atomic' },
      hidden: [],
      excluded: ['Pay', 'Interrupted', 'LostReply', 'Respond', 'replicas[0].Reset'],
      observeAt: 'outcome',
    });
  };
  const bound = await operator(1).bind(Payment(1));
  expectTypeOf<keyof typeof bound.outcomes>().toBeNever();
  await expect(bound.decodeCommand({ name: 'Flush1' })).resolves.toEqual({ name: 'Flush1' });
  await expect(operator(2).bind(Payment(1))).rejects.toThrow('Flush2');
});

it('rejects duplicate classifications even within an outcome list or across commands', async () => {
  const duplicate = Spec.project(Payment, { ...client, outcomes: { Pay: [...client.outcomes.Pay, 'Respond'] } });
  await expect(duplicate.bind(Payment(1))).rejects.toThrow('Respond');
  const shared = Spec.project(Payment, {
    ...client,
    commands: ['Pay', 'Flush1'],
    outcomes: { Pay: client.outcomes.Pay, Flush1: ['LostReply'] },
    excluded: [],
  });
  await expect(shared.bind(Payment(1))).rejects.toThrow('LostReply');
  const overlap = Spec.project(Payment, { ...client, hidden: [...client.hidden, 'Flush1'] });
  await expect(overlap.bind(Payment(1))).rejects.toThrow('Flush1');
});

it('captures the declared roles once and rejects unsupported command bindings', async () => {
  const hidden = [...client.hidden];
  const outcomes = { Pay: [...client.outcomes.Pay] };
  const projection = Spec.project(Payment, { ...client, outcomes, hidden });
  hidden.length = 0;
  outcomes.Pay.length = 0;
  const bound = await projection.bind(Payment(1));
  expectTypeOf(bound.outcomes.Pay).toEqualTypeOf<Readonly<typeof outcomes.Pay>>();
  expect(bound.hidden).toEqual(client.hidden);
  expect(bound.outcomes).toEqual(client.outcomes);
  const binding = { name: 'Pay', payload: Schema.natural(), action: 'Flush1' } as const;
  expect(() => Spec.project(Payment, { ...client, commands: [binding] })).toThrow('parameterize');
});
