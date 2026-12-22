import { Expr, Schema, Spec } from 'fudokit';
import type { CapabilitiesOf } from 'fudokit/testing';

// Single-request contract for the interchange fixture. The client can ask to pay,
// but it cannot choose the server's receipt or invoke a commit directly.
const token = Schema.literals('none', 'r1', 'r2');
export function definePayment(allowLoss: boolean) {
  return Spec.define('Payment', {
    state: {
      phase: Schema.literals('idle', 'busy', 'durable'),
      commits: Schema.natural(),
      receipt: token,
      reply: token,
    },
    rules: ({ phase, commits, receipt, reply }) => {
      const idle = phase.eq('idle');
      const busy = phase.eq('busy');
      const durable = phase.eq('durable');
      const empty = receipt.eq('none');
      return [
        Spec.init(idle),
        Spec.init(commits.eq(0)),
        Spec.init(empty),
        Spec.init(reply.eq('none')),
        Spec.action('Pay', { when: idle, updates: [Spec.set(phase, 'busy'), Spec.set(reply, 'none')] }),
        ...(['r1', 'r2'] as const).map(id =>
          Spec.action(`Commit_${id}` as const, {
            when: Expr.and(busy, empty),
            updates: [Spec.set(commits, commits.add(1)), Spec.set(receipt, id), Spec.set(phase, 'durable')],
          }),
        ),
        Spec.action('Reuse', { when: Expr.and(busy, Expr.not(empty)), updates: [Spec.set(phase, 'durable')] }),
        Spec.action('LostReply', { when: Expr.and(durable, allowLoss), updates: [Spec.set(phase, 'idle')] }),
        Spec.action('Respond', { when: durable, updates: [Spec.set(phase, 'idle'), Spec.set(reply, receipt)] }),
        Spec.invariant('AtMostOnce', commits.lte(1)),
        Spec.action('Interrupted', { when: Expr.and(busy, empty), updates: [Spec.set(phase, 'idle')] }),
      ];
    },
  });
}

export const Payment = definePayment(true);

const RequestId: Schema.Validator<string, number> = {
  '~standard': {
    version: 1,
    vendor: 'payment',
    validate: raw => (raw === '42' ? { value: Number(raw) } : { issues: [{ message: 'Expected request ID "42"' }] }),
  },
};

export function clientFor(payment: typeof Payment) {
  return Spec.project(payment, {
    commands: [{ name: 'Pay', payload: RequestId }],
    observations: ['commits', 'receipt', 'reply'],
    outcomes: { Pay: ['Respond', 'LostReply', 'Interrupted'] },
    hidden: ['Commit_r1', 'Commit_r2', 'Reuse'],
    excluded: [],
    observeAt: 'outcome',
  });
}

export const Client = clientFor(Payment);

export const capabilities = {
  revision: 'payment-42/1',
  inputs: { Pay: ['42'] },
  controls: {
    afterMutation: { command: 'Pay', attempts: [1], aim: 'Interrupted' },
    dropReply: { command: 'Pay', attempts: [1], aim: 'LostReply', required: false },
  },
  supportedControls: ['afterMutation', 'dropReply'],
} as const satisfies CapabilitiesOf<typeof Client>;

export const bounds = { maxCommands: 2, maxCases: 8, endOn: ['Respond'] } as const;
