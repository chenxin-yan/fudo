import { expect, it } from 'vite-plus/test';

import type { Checker } from '../../src/index.ts';
import { Schema, Spec } from '../../src/index.ts';
import { conformance } from '../support/providers.ts';

const Workflow = Spec.define('Workflow', {
  input: Schema.literals('done', 'stuck', 'early', 'other', 'final', 'no-stop', 'TerminalIsIdle', 'terminal'),
  state: { step: Schema.natural() },
  rules: ({ step }, scenario) => [
    Spec.init(step.eq(0)),
    Spec.action('Advance', {
      when: step.lt(scenario === 'stuck' ? 1 : 2),
      updates: [Spec.set(step, step.add(1))],
    }),
    ...(scenario === 'no-stop' ? [] : [Spec.terminal(step.eq(scenario === 'early' ? 1 : 2))]),
    ...(scenario === 'other' ? [Spec.action('Transfer', { when: step.eq(2), updates: [Spec.set(step, 0)] })] : []),
    ...(scenario === 'TerminalIsIdle' || scenario === 'terminal' ? [Spec.invariant(scenario, step.lt(2))] : []),
    ...(scenario === 'final' ? [Spec.invariant('BeforeEnd', step.lt(2))] : []),
  ],
});

conformance('terminal', (verify, checker) => {
  const check = (scenario: Schema.Input<typeof Workflow.inputSchema>) => verify(Workflow(scenario));

  it('allows only genuine stops and keeps final invariants and other work visible', async () => {
    expect(await check('done')).toMatchObject({ _tag: 'Passed', distinctStates: 3 });
    expect(await check('stuck')).toMatchObject({
      _tag: 'Deadlock',
      trace: [{ state: { step: 0 } }, { action: 'Advance', state: { step: 1 } }],
    });
    expect(await check('early')).toMatchObject({ _tag: 'Violation', reason: 'terminal-overlap', property: 'terminal' });
    expect(await check('other')).toMatchObject({ _tag: 'Violation', reason: 'terminal-overlap' });
    expect(await check('final')).toMatchObject({ _tag: 'Violation', property: 'BeforeEnd' });
  });

  it('rejects provider claims about a terminal check that was not requested', async () => {
    const invalid: Checker = {
      async run(artifacts, options) {
        const result = await checker.run(artifacts, options);
        return { ...result, _tag: 'ViolatedInvariant', id: 'TerminalIsIdle', trace: [{ state: { step: 0 } }] };
      },
    };
    await expect(Spec.check(Workflow('no-stop'), { checker: invalid })).rejects.toMatchObject({
      _tag: 'CheckerError',
      message: expect.stringContaining('TerminalIsIdle'),
    });
  });

  it.each(['TerminalIsIdle', 'terminal'] as const)('preserves a user invariant named %s', async name => {
    expect(await check(name)).toMatchObject({ _tag: 'Violation', reason: 'invariant', property: name });
  });
});
