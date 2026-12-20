import { Effect, Schema } from 'effect';
import { describe, expect, it, vi } from 'vite-plus/test';

import { Expr, Spec } from '../../src/index.ts';
import { run } from '../../src/internal/runner.ts';

vi.mock('../../src/internal/runner.ts', { spy: true });

describe.skipIf(!process.env.TLA2TOOLS_JAR)('progress under explicit scheduling assumptions', () => {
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
    const unfair = await Effect.runPromise(Spec.check(Retry(false)));
    expect(unfair).toMatchObject({
      _tag: 'Violation',
      property: 'EveryReply',
      safety: {
        _tag: 'Passed',
        evidence: { artifacts: { config: expect.stringContaining('INVARIANT p0_ReplyHasReceipt') } },
      },
      reachability: [{ _tag: 'Reached', name: 'CanRetry' }],
    });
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
    const fair = await Effect.runPromise(Spec.check(Retry(true)));
    expect(fair._tag).toBe('Passed');
    expect(fair.progress.map(r => r._tag)).toEqual(['Passed', 'Passed']);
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
    vi.mocked(run).mockImplementationOnce((artifacts, options) => run(artifacts, { ...options, timeoutMs: 1 }));
    const weak = await Effect.runPromise(Spec.check(Link('weak')));
    expect(weak).toMatchObject({
      _tag: 'Violation',
      reason: 'temporal',
      safety: { _tag: 'Inconclusive', reason: 'timeout', evidence: { timedOut: true } },
      loop: { _tag: 'Cycle', action: 'Toggle', toIndex: 0 },
    });
    expect(await Effect.runPromise(Spec.check(Link('strong')))).toMatchObject({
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
    expect((await Effect.runPromise(Spec.check(Replica(undefined)))).progress).toMatchObject([
      { name: 'Recovery', _tag: 'Passed' },
      { name: 'Stable', _tag: 'Violation', loop: { _tag: 'Cycle' } },
    ]);
  });

  it('does not treat vacuous response as evidence of a reachable trigger', async () => {
    const Idle = Spec.define('Idle', Schema.Void, function* () {
      const ready = yield* Spec.state('ready', Schema.Boolean);
      yield* Spec.init(Expr.eq(ready, false));
      yield* Spec.action('Idle', { updates: [Spec.set(ready, ready)] });
      yield* Spec.leadsTo('Response', { when: ready, eventually: Expr.not(ready) });
      yield* Spec.reachable('Trigger', ready);
    });
    expect(await Effect.runPromise(Spec.check(Idle(undefined)))).toMatchObject({
      _tag: 'Unreachable',
      progress: [{ _tag: 'Passed', fairness: [] }],
      reachability: [{ _tag: 'Unreachable' }],
    });
  });
});
