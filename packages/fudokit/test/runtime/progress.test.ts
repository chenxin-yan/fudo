import { Effect, Schema } from 'effect';
import { expect, expectTypeOf, it } from 'vite-plus/test';

import { Expr, Spec } from '../../src/index.ts';
import { conformance, limitQuery } from './providers.ts';

conformance('progress under explicit scheduling assumptions', (check, layer) => {
  const Retry = Spec.define('Retry', Schema.Boolean, function* (fairReturns) {
    const phase = yield* Spec.state('phase', Schema.Literals(['ready', 'replied', 'down']));
    const receipt = yield* Spec.state('receipt', Schema.Boolean);
    const ready = Expr.eq(phase, 'ready');
    const replied = Expr.eq(phase, 'replied');
    yield* Spec.init(ready);
    yield* Spec.init(Expr.eq(receipt, false));
    yield* Spec.action('Commit', {
      fairness: 'weak',
      when: Expr.and(ready, Expr.not(receipt)),
      updates: [Spec.set(receipt, true), Spec.set(phase, 'replied')],
    });
    yield* Spec.action('Crash', { when: replied, updates: [Spec.set(phase, 'down')] });
    yield* Spec.action('Retry', { when: Expr.eq(phase, 'down'), updates: [Spec.set(phase, 'ready')] });
    yield* Spec.action('ReturnReceipt', {
      ...(fairReturns && { fairness: 'weak' }),
      when: Expr.and(ready, receipt),
      updates: [Spec.set(phase, 'replied')],
    });
    yield* Spec.invariant('ReplyHasReceipt', Expr.implies(replied, receipt));
    yield* Spec.reachable('CanRetry', Expr.and(ready, receipt));
    yield* Spec.eventually('FirstReply', replied);
    yield* Spec.leadsTo('EveryReply', { when: ready, eventually: replied });
  });

  it('separates the first reply from a response to every retry', async () => {
    const unfair = await Effect.runPromise(check(Retry(false)));
    expect(unfair).toMatchObject({
      _tag: 'Violation',
      property: 'EveryReply',
      safety: {
        _tag: 'Passed',
        evidence: { artifacts: { config: expect.stringContaining('INVARIANT p0_ReplyHasReceipt') } },
      },
      reachability: [{ _tag: 'Reached', name: 'CanRetry' }],
    });
    expectTypeOf<'incomplete-obligation'>().not.toExtend<Spec.Progress['reason']>();
    expectTypeOf<'incomplete-obligation'>().not.toExtend<Spec.Report['safety']['reason']>();
    expect(unfair).not.toHaveProperty('name');
    expect(unfair).not.toHaveProperty('fairness');
    expect(unfair.evidence).toBe(unfair.progress[1]?.evidence);
    expect(unfair.evidence.artifacts.config).toContain('PROPERTY Progress');
    expect(unfair.progress).toMatchObject([
      { name: 'FirstReply', _tag: 'Passed' },
      {
        name: 'EveryReply',
        _tag: 'Violation',
        loop: { _tag: 'Stuttering' },
        fairness: [{ action: 'Commit', kind: 'weak' }],
        trace: [
          { state: { phase: 'ready' } },
          { action: 'Commit' },
          { action: 'Crash' },
          { action: 'Retry', state: { receipt: true } },
        ],
      },
    ]);
  });

  it('replies to every retry when returning the receipt is weakly fair', async () => {
    const fair = await Effect.runPromise(check(Retry(true)));
    expect(fair._tag).toBe('Passed');
    expect(fair.progress.map(r => r._tag)).toEqual(['Passed', 'Passed']);
  });

  it('identifies a timed-out property without changing the safety verdict', async () => {
    const limited = limitQuery(layer, artifacts => artifacts.temporal === 'FirstReply');
    const report = await Effect.runPromise(limited(Retry(true)));
    expect(report).toMatchObject({
      _tag: 'Inconclusive',
      reason: 'incomplete-obligation',
      name: 'FirstReply',
      kind: 'progress',
      safety: { _tag: 'Passed' },
      progress: [{ _tag: 'Inconclusive', reason: 'timeout' }, { _tag: 'Passed' }],
    });
    expect(report).not.toHaveProperty('fairness');
    expect(report.evidence).toBe(report.progress[0]?.evidence);
  });

  it('distinguishes infinitely many opportunities from continuous enablement', async () => {
    const Link = Spec.define('Link', Schema.Literals(['weak', 'strong']), function* (fairness) {
      const online = yield* Spec.state('online', Schema.Boolean);
      const delivered = yield* Spec.state('delivered', Schema.Boolean);
      yield* Spec.init(Expr.eq(online, true));
      yield* Spec.init(Expr.eq(delivered, false));
      yield* Spec.action('Toggle', { fairness: 'weak', updates: [Spec.set(online, Expr.not(online))] });
      yield* Spec.action('Send', {
        fairness,
        when: Expr.and(online, Expr.not(delivered)),
        updates: [Spec.set(delivered, true)],
      });
      yield* Spec.eventually('Delivered', delivered);
    });
    // Limit only the safety run. The temporal search can still prove a violation.
    const limited = limitQuery(layer, artifacts => artifacts.temporal === undefined);
    const weak = await Effect.runPromise(limited(Link('weak')));
    expect(weak).toMatchObject({
      _tag: 'Violation',
      reason: 'temporal',
      safety: { _tag: 'Inconclusive', reason: 'timeout' },
      loop: { _tag: 'Cycle', action: 'Toggle', toIndex: 0 },
    });
    expect(await Effect.runPromise(check(Link('strong')))).toMatchObject({
      _tag: 'Passed',
      progress: [{ fairness: [{ kind: 'weak' }, { kind: 'strong' }] }],
    });
  });

  it('distinguishes repeated repair from permanent agreement after one write', async () => {
    const Replica = Spec.define('Replica', Schema.Void, function* () {
      const hub = yield* Spec.state('hub', Schema.Boolean);
      const replica = yield* Spec.state('replica', Schema.Boolean);
      yield* Spec.init(Expr.eq(hub, false));
      yield* Spec.init(Expr.eq(replica, false));
      yield* Spec.action('Write', { when: Expr.not(hub), updates: [Spec.set(hub, true)] });
      const current = Expr.eq(hub, replica);
      yield* Spec.action('Repair', { fairness: 'weak', when: Expr.not(current), updates: [Spec.set(replica, hub)] });
      yield* Spec.action('Replay', { when: replica, updates: [Spec.set(replica, false)] });
      yield* Spec.leadsTo('Recovery', { when: Expr.not(current), eventually: current });
      yield* Spec.stabilizes('Stable', current);
    });
    expect((await Effect.runPromise(check(Replica(undefined)))).progress).toMatchObject([
      { name: 'Recovery', _tag: 'Passed' },
      { name: 'Stable', _tag: 'Violation', loop: { _tag: 'Cycle' } },
    ]);
  });

  it('keeps a safety violation decisive when progress and reachability also fail', async () => {
    const Idle = Spec.define('Idle', function* () {
      const ready = yield* Spec.state('ready', Schema.Boolean);
      yield* Spec.init(Expr.eq(ready, false));
      yield* Spec.action('Wait', { updates: [Spec.set(ready, ready)] });
      yield* Spec.invariant('AlwaysReady', ready);
      yield* Spec.reachable('CanBeReady', ready);
      yield* Spec.eventually('EventuallyReady', ready);
    });
    const report = await Effect.runPromise(check(Idle()));
    expect(report).toMatchObject({
      _tag: 'Violation',
      reason: 'invariant',
      property: 'AlwaysReady',
      reachability: [{ name: 'CanBeReady', _tag: 'Unreachable' }],
      progress: [{ name: 'EventuallyReady', _tag: 'Violation', reason: 'temporal' }],
    });
    expect(report.evidence).toBe(report.safety.evidence);
  });

  it('does not treat vacuous response as evidence of a reachable trigger', async () => {
    const Idle = Spec.define('Idle', Schema.Void, function* () {
      const ready = yield* Spec.state('ready', Schema.Boolean);
      yield* Spec.init(Expr.eq(ready, false));
      yield* Spec.action('Idle', { updates: [Spec.set(ready, ready)] });
      yield* Spec.leadsTo('Response', { when: ready, eventually: Expr.not(ready) });
      yield* Spec.reachable('Trigger', ready);
    });
    expect(await Effect.runPromise(check(Idle(undefined)))).toMatchObject({
      _tag: 'Unreachable',
      progress: [{ _tag: 'Passed', fairness: [] }],
      reachability: [{ _tag: 'Unreachable' }],
    });
  });
});
