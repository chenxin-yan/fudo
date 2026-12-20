import { Effect, Schema } from 'effect';
import { expect, it } from 'vite-plus/test';

import { Checker, Expr, Spec } from '../../src/index.ts';
import { conformance } from './providers.ts';

const Workflow = Spec.define('Workflow', Schema.String, function* (scenario) {
  const n = yield* Spec.state('step', Schema.Natural);
  yield* Spec.init(Expr.eq(n, 0));
  yield* Spec.action('Advance', {
    when: Expr.lt(n, scenario === 'stuck' ? 1 : 2),
    updates: [Spec.set(n, Expr.add(n, 1))],
  });
  if (scenario !== 'no-stop') {
    yield* Spec.terminal(Expr.eq(n, scenario === 'early' ? 1 : 2));
  }
  if (scenario === 'other') {
    yield* Spec.action('Transfer', { when: Expr.eq(n, 2), updates: [Spec.set(n, 0)] });
  }
  if (scenario === 'collision') {
    yield* Spec.invariant('TerminalIsIdle', Expr.lt(n, 2));
  }
  if (scenario === 'final') {
    yield* Spec.invariant('BeforeEnd', Expr.lt(n, 2));
  }
});

conformance('terminal', (verify, layer) => {
  const check = (scenario: string) => Effect.runPromise(verify(Workflow(scenario)));

  it('allows only genuine stops and keeps final invariants and other work visible', async () => {
    expect(await check('done')).toMatchObject({ _tag: 'Passed', distinctStates: 3 });
    expect(await check('stuck')).toMatchObject({
      _tag: 'Deadlock',
      trace: [{ state: { step: 0 } }, { action: 'Advance', state: { step: 1 } }],
    });
    expect(await check('early')).toMatchObject({ _tag: 'Violation', reason: 'terminal-overlap' });
    expect(await check('other')).toMatchObject({ _tag: 'Violation', reason: 'terminal-overlap' });
    expect(await check('final')).toMatchObject({ _tag: 'Violation', property: 'BeforeEnd' });
  });
  it('rejects provider claims about a terminal check that was not requested', async () => {
    const program = Effect.gen(function* () {
      const checker = yield* Checker;
      const invalid = Checker.of({
        run: (artifacts, options) =>
          checker.run(artifacts, options).pipe(
            Effect.map(result => ({
              ...result,
              _tag: 'ViolatedInvariant' as const,
              id: 'TerminalIsIdle',
              trace: [],
            })),
          ),
      });
      return yield* Spec.check(Workflow('no-stop')).pipe(Effect.provideService(Checker, invalid), Effect.flip);
    });
    expect(await Effect.runPromise(program.pipe(Effect.provide(layer)))).toMatchObject({
      _tag: 'CheckerError',
      message: expect.stringContaining('TerminalIsIdle'),
    });
  });

  it('distinguishes the internal overlap rule from a user property with the same name', async () => {
    expect(await check('collision')).toMatchObject({
      _tag: 'Violation',
      reason: 'invariant',
      property: 'TerminalIsIdle',
    });
  });
});
