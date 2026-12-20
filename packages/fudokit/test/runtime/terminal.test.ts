import { Effect, Schema } from 'effect';
import { expect, it } from 'vite-plus/test';

import { Expr, Spec } from '../../src/index.ts';

const Workflow = Spec.define('Workflow', Schema.String, function* (scenario) {
  const n = yield* Spec.state('step', Schema.Natural);
  yield* Spec.init(Expr.eq(n, 0));
  yield* Spec.action('Advance', {
    when: Expr.lt(n, scenario === 'stuck' ? 1 : 2),
    updates: [Spec.set(n, Expr.add(n, 1))],
  });
  yield* Spec.terminal(Expr.eq(n, scenario === 'early' ? 1 : 2));
  if (scenario === 'other') {
    yield* Spec.action('Transfer', { when: Expr.eq(n, 2), updates: [Spec.set(n, 0)] });
  }
  if (scenario === 'final') {
    yield* Spec.invariant('BeforeEnd', Expr.lt(n, 2));
  }
});

const check = (scenario: string) => Effect.runPromise(Spec.check(Workflow(scenario)));

it.skipIf(!process.env.TLA2TOOLS_JAR)(
  'allows only genuine stops and keeps final invariants and other work visible',
  async () => {
    expect(await check('done')).toMatchObject({ _tag: 'Passed', distinctStates: 3 });
    expect(await check('stuck')).toMatchObject({
      _tag: 'Deadlock',
      trace: [{ state: { step: 0 } }, { action: 'Advance', state: { step: 1 } }],
    });
    expect(await check('early')).toMatchObject({ _tag: 'Violation', reason: 'terminal-overlap' });
    expect(await check('other')).toMatchObject({ _tag: 'Violation', reason: 'terminal-overlap' });
    expect(await check('final')).toMatchObject({ _tag: 'Violation', property: 'BeforeEnd' });
  },
);
