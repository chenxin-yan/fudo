import { Effect, Schema } from 'effect';
import { expect, expectTypeOf, it } from 'vite-plus/test';

import { Expr, Spec } from '../../src/index.ts';
import { conformance, limitQuery } from './providers.ts';

const Counter = Spec.define('Counter', Schema.Boolean, function* (unsafe) {
  const n = yield* Spec.state('n', Schema.Natural);
  yield* Spec.init(Expr.eq(n, 0));
  yield* Spec.action('Inc', { when: Expr.lt(n, 2), updates: [Spec.set(n, Expr.add(n, 1))] });
  yield* Spec.terminal(Expr.eq(n, 2));
  if (unsafe) {
    yield* Spec.reachable('Enabled', Expr.gt(2, 0));
    yield* Spec.reachable('one', Expr.eq(n, 1));
    yield* Spec.invariant('BelowTwo', Expr.lt(n, 2));
  } else {
    for (const target of [0, 1, 2, 3]) {
      yield* Spec.reachable('visit ' + target, Expr.eq(n, target));
    }
  }
});

conformance('reachability', (check, layer) => {
  it('reports independent witnesses and proves absence only after completion', async () => {
    const report = await Effect.runPromise(check(Counter(false)));
    expect(report).toMatchObject({ _tag: 'Unreachable', targets: ['visit 3'] });
    expect(report.reachability).toMatchObject([
      { name: 'visit 0', _tag: 'Reached', witness: [{ state: { n: 0 } }] },
      { name: 'visit 1', _tag: 'Reached', witness: [{ state: { n: 0 } }, { action: 'Inc', state: { n: 1 } }] },
      {
        name: 'visit 2',
        _tag: 'Reached',
        witness: [{ state: { n: 0 } }, { action: 'Inc', state: { n: 1 } }, { action: 'Inc', state: { n: 2 } }],
      },
      { name: 'visit 3', _tag: 'Unreachable' },
    ]);
    expect(await Effect.runPromise(check(Counter(true)))).toMatchObject({
      _tag: 'Violation',
      property: 'BelowTwo',
      reachability: [
        { name: 'Enabled', _tag: 'Reached', witness: [{ state: { n: 0 } }] },
        { name: 'one', _tag: 'Reached' },
      ],
    });
    expect(await Effect.runPromise(check(Counter(true), { timeoutMs: 1 }))).toMatchObject({
      _tag: 'Inconclusive',
      reachability: [{ _tag: 'Inconclusive' }, { _tag: 'Inconclusive' }],
    });
  });

  it('keeps a deadlock and a witness on a different branch', async () => {
    const Fork = Spec.define('Fork', Schema.Void, function* () {
      const n = yield* Spec.state('n', Schema.Natural);
      yield* Spec.init(Expr.eq(n, 0));
      yield* Spec.action('Stall', { when: Expr.eq(n, 0), updates: [Spec.set(n, 1)] });
      yield* Spec.action('Continue', { when: Expr.eq(n, 0), updates: [Spec.set(n, 2)] });
      yield* Spec.action('Finish', { when: Expr.eq(n, 2), updates: [Spec.set(n, 3)] });
      yield* Spec.reachable('Finish', Expr.eq(n, 3));
      yield* Spec.reachable('Beyond', Expr.eq(n, 4));
    });
    expect(await Effect.runPromise(check(Fork(undefined)))).toMatchObject({
      _tag: 'Deadlock',
      reachability: [
        { _tag: 'Reached', witness: [{ state: { n: 0 } }, { action: 'Continue' }, { action: 'Finish' }] },
        { _tag: 'Unreachable' },
      ],
    });
  });

  it('does not let terminal overlap stop a witness search', async () => {
    const Early = Spec.define('Early', Schema.Void, function* () {
      const n = yield* Spec.state('n', Schema.Natural);
      yield* Spec.init(Expr.eq(n, 0));
      yield* Spec.action('Inc', { when: Expr.lt(n, 2), updates: [Spec.set(n, Expr.add(n, 1))] });
      yield* Spec.terminal(Expr.eq(n, 1));
      yield* Spec.reachable('Two', Expr.eq(n, 2));
    });
    const report = await Effect.runPromise(check(Early(undefined)));
    expectTypeOf<'witness'>().not.toExtend<Spec.Report['reason']>();
    expect(report).toMatchObject({
      _tag: 'Violation',
      reason: 'terminal-overlap',
      reachability: [{ _tag: 'Reached', witness: [{ state: { n: 0 } }, { state: { n: 1 } }, { state: { n: 2 } }] }],
    });
  });

  it('explains an incomplete witness search without masking the safety failure', async () => {
    const Balance = Spec.define('Balance', function* () {
      const n = yield* Spec.state('n', Schema.Natural);
      yield* Spec.init(Expr.eq(n, 0));
      yield* Spec.action('Debit', { updates: [Spec.set(n, Expr.sub(n, 1))] });
      yield* Spec.invariant('Positive', Expr.gt(n, 0));
      yield* Spec.reachable('Surplus', Expr.gt(n, 1));
    });
    const report = await Effect.runPromise(check(Balance()));
    expect(report).toMatchObject({
      _tag: 'Violation',
      property: 'Positive',
      reachability: [
        {
          _tag: 'Inconclusive',
          name: 'Surplus',
          stop: {
            _tag: 'Violation',
            reason: 'schema',
            trace: [{ state: { n: 0 } }, { action: 'Debit', state: { n: -1 } }],
          },
        },
      ],
    });
  });

  it('identifies each completed miss and attributes incomplete searches to the right target', async () => {
    const Targets = Spec.define('Targets', Schema.Boolean, function* (includeMisses) {
      const n = yield* Spec.state('n', Schema.Int);
      yield* Spec.init(Expr.eq(n, 0));
      yield* Spec.action('Stay', { updates: [Spec.set(n, n)] });
      yield* Spec.reachable('slow', Expr.eq(n, 0));
      if (includeMisses) {
        yield* Spec.reachable('one', Expr.eq(n, 1));
        yield* Spec.reachable('two', Expr.eq(n, 2));
      }
    });
    const limited = limitQuery(layer, artifacts => artifacts.names.invariants.NoWitness === 'slow');
    const report = await Effect.runPromise(limited(Targets(true)));
    expect(report).toMatchObject({
      _tag: 'Unreachable',
      targets: ['one', 'two'],
      safety: { _tag: 'Passed' },
      reachability: [{ _tag: 'Inconclusive' }, { _tag: 'Unreachable' }, { _tag: 'Unreachable' }],
    });
    expect(report).not.toHaveProperty('name');
    expect(report.evidence).toBe(report.reachability[1]?.evidence);
    const incomplete = await Effect.runPromise(limited(Targets(false)));
    expect(incomplete).toMatchObject({ _tag: 'Inconclusive', reason: 'incomplete-obligation', name: 'slow' });
    expect(incomplete.evidence).toBe(incomplete.reachability[0]?.evidence);
    expect(incomplete.reachability[0]).toMatchObject({ stop: { _tag: 'Inconclusive', reason: 'timeout' } });
  });
});
