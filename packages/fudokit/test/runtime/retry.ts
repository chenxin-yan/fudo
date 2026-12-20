import { Schema } from 'effect';

import { Expr, Spec } from '../../src/index.ts';

export const Retry = Spec.define('Retry', Schema.Boolean, function* (atomic) {
  const phase = yield* Spec.state('phase', Schema.Literals(['ready', 'pending', 'down', 'replied']));
  const receipt = yield* Spec.state('receipt', Schema.Boolean);
  const commits = yield* Spec.state('commits', Schema.Natural);
  yield* Spec.init(Expr.eq(phase, 'ready'));
  yield* Spec.init(Expr.eq(receipt, false));
  yield* Spec.init(Expr.eq(commits, 0));

  const ready = Expr.eq(phase, 'ready');
  const pending = Expr.eq(phase, 'pending');
  const save = [Spec.set(receipt, true), Spec.set(phase, 'replied')];
  yield* Spec.action('Commit', {
    when: Expr.and(ready, Expr.not(receipt)),
    updates: [Spec.set(commits, Expr.add(commits, 1)), ...(atomic ? save : [Spec.set(phase, 'pending')])],
  });
  if (!atomic) {
    yield* Spec.action('Save', { when: pending, updates: save });
  }
  yield* Spec.action('Crash', {
    when: Expr.or(pending, Expr.eq(phase, 'replied')),
    updates: [Spec.set(phase, 'down')],
  });
  yield* Spec.action('Retry', { when: Expr.eq(phase, 'down'), updates: [Spec.set(phase, 'ready')] });
  yield* Spec.action('ReturnReceipt', { when: Expr.and(ready, receipt), updates: [Spec.set(phase, 'replied')] });
  yield* Spec.invariant('AtMostOnce', Expr.lte(commits, 1));
});
