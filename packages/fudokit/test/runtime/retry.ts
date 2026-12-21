import { Expr, Schema, Spec } from '../../src/index.ts';

export const Retry = Spec.define('Retry', {
  input: Schema.boolean(),
  state: {
    phase: Schema.literals('ready', 'pending', 'down', 'replied'),
    receipt: Schema.boolean(),
    commits: Schema.natural(),
  },
  rules: ({ phase, receipt, commits }, atomic) => {
    const ready = Expr.eq(phase, 'ready');
    const pending = Expr.eq(phase, 'pending');
    const save = [Spec.set(receipt, true), Spec.set(phase, 'replied')];
    return [
      Spec.init(ready),
      Spec.init(Expr.eq(receipt, false)),
      Spec.init(Expr.eq(commits, 0)),
      Spec.action('Commit', {
        when: Expr.and(ready, Expr.not(receipt)),
        updates: [Spec.set(commits, Expr.add(commits, 1)), ...(atomic ? save : [Spec.set(phase, 'pending')])],
      }),
      ...(atomic ? [] : [Spec.action('Save', { when: pending, updates: save })]),
      Spec.action('Crash', {
        when: Expr.or(pending, Expr.eq(phase, 'replied')),
        updates: [Spec.set(phase, 'down')],
      }),
      Spec.action('Retry', { when: Expr.eq(phase, 'down'), updates: [Spec.set(phase, 'ready')] }),
      Spec.action('ReturnReceipt', { when: Expr.and(ready, receipt), updates: [Spec.set(phase, 'replied')] }),
      Spec.invariant('AtMostOnce', Expr.lte(commits, 1)),
    ];
  },
});
