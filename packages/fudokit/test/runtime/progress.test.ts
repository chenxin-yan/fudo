import { expect, expectTypeOf, it } from 'vite-plus/test';

import { Expr, Schema, Spec } from '../../src/index.ts';
import { conformance, limitQuery } from './providers.ts';

conformance('progress under explicit scheduling assumptions', (check, checker) => {
  const Retry = Spec.define('Retry', {
    input: Schema.boolean(),
    state: { phase: Schema.literals('ready', 'replied', 'down'), receipt: Schema.boolean() },
    rules: ({ phase, receipt }, fairReturns) => {
      const ready = Expr.eq(phase, 'ready');
      const replied = Expr.eq(phase, 'replied');
      return [
        Spec.init(ready),
        Spec.init(Expr.eq(receipt, false)),
        Spec.action('Commit', {
          fairness: 'weak',
          when: Expr.and(ready, Expr.not(receipt)),
          updates: [Spec.set(receipt, true), Spec.set(phase, 'replied')],
        }),
        Spec.action('Crash', { when: replied, updates: [Spec.set(phase, 'down')] }),
        Spec.action('Retry', { when: Expr.eq(phase, 'down'), updates: [Spec.set(phase, 'ready')] }),
        Spec.action('ReturnReceipt', {
          ...(fairReturns && { fairness: 'weak' as const }),
          when: Expr.and(ready, receipt),
          updates: [Spec.set(phase, 'replied')],
        }),
        Spec.invariant('ReplyHasReceipt', Expr.implies(replied, receipt)),
        Spec.reachable('CanRetry', Expr.and(ready, receipt)),
        Spec.eventually('FirstReply', replied),
        Spec.leadsTo('EveryReply', { when: ready, eventually: replied }),
      ];
    },
  });

  it('separates the first reply from a response to every retry', async () => {
    const unfair = await check(Retry(false));
    expect(unfair).toMatchObject({
      _tag: 'Violation',
      property: 'EveryReply',
      safety: {
        _tag: 'Passed',
        evidence: { artifacts: { config: expect.stringContaining('INVARIANT p0_ReplyHasReceipt') } },
      },
      reachability: [{ _tag: 'Reached', name: 'CanRetry' }],
    });
    expectTypeOf<'incomplete-obligation'>().not.toExtend<Spec.Report<typeof Retry>['progress'][number]['reason']>();
    expectTypeOf<'incomplete-obligation'>().not.toExtend<Spec.Report<typeof Retry>['safety']['reason']>();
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
    const fair = await check(Retry(true));
    expect(fair._tag).toBe('Passed');
    expect(fair.progress.map(r => r._tag)).toEqual(['Passed', 'Passed']);
  });

  it('identifies a timed-out property without changing the safety verdict', async () => {
    const limited = limitQuery(checker, artifacts => artifacts.temporal === 'FirstReply');
    const report = await limited(Retry(true));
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
    const Link = Spec.define('Link', {
      input: Schema.literals('weak', 'strong'),
      state: { online: Schema.boolean(), delivered: Schema.boolean() },
      rules: ({ online, delivered }, fairness) => [
        Spec.init(Expr.eq(online, true)),
        Spec.init(Expr.eq(delivered, false)),
        Spec.action('Toggle', { fairness: 'weak', updates: [Spec.set(online, Expr.not(online))] }),
        Spec.action('Send', {
          fairness,
          when: Expr.and(online, Expr.not(delivered)),
          updates: [Spec.set(delivered, true)],
        }),
        Spec.eventually('Delivered', delivered),
      ],
    });
    // Limit only the safety run. The temporal search can still prove a violation.
    const limited = limitQuery(checker, artifacts => artifacts.temporal === undefined);
    const weak = await limited(Link('weak'));
    expect(weak).toMatchObject({
      _tag: 'Violation',
      reason: 'temporal',
      safety: { _tag: 'Inconclusive', reason: 'timeout' },
      loop: { _tag: 'Cycle', action: 'Toggle', toIndex: 0 },
    });
    expect(await check(Link('strong'))).toMatchObject({
      _tag: 'Passed',
      progress: [{ fairness: [{ kind: 'weak' }, { kind: 'strong' }] }],
    });
  });

  it('distinguishes repeated repair from permanent agreement after one write', async () => {
    const Replica = Spec.define('Replica', {
      state: { hub: Schema.boolean(), replica: Schema.boolean() },
      rules: ({ hub, replica }) => {
        const current = Expr.eq(hub, replica);
        return [
          Spec.init(Expr.eq(hub, false)),
          Spec.init(Expr.eq(replica, false)),
          Spec.action('Write', { when: Expr.not(hub), updates: [Spec.set(hub, true)] }),
          Spec.action('Repair', { fairness: 'weak', when: Expr.not(current), updates: [Spec.set(replica, hub)] }),
          Spec.action('Replay', { when: replica, updates: [Spec.set(replica, false)] }),
          Spec.leadsTo('Recovery', { when: Expr.not(current), eventually: current }),
          Spec.stabilizes('Stable', current),
        ];
      },
    });
    expect((await check(Replica())).progress).toMatchObject([
      { name: 'Recovery', _tag: 'Passed' },
      { name: 'Stable', _tag: 'Violation', loop: { _tag: 'Cycle' } },
    ]);
  });

  it('keeps a safety violation decisive when progress and reachability also fail', async () => {
    const Idle = Spec.define('Idle', {
      state: { ready: Schema.boolean() },
      rules: ({ ready }) => [
        Spec.init(Expr.eq(ready, false)),
        Spec.action('Wait', { updates: [Spec.set(ready, ready)] }),
        Spec.invariant('AlwaysReady', ready),
        Spec.reachable('CanBeReady', ready),
        Spec.eventually('EventuallyReady', ready),
      ],
    });
    const report = await check(Idle());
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
    const Idle = Spec.define('Idle', {
      state: { ready: Schema.boolean() },
      rules: ({ ready }) => [
        Spec.init(Expr.eq(ready, false)),
        Spec.action('Idle', { updates: [Spec.set(ready, ready)] }),
        Spec.leadsTo('Response', { when: ready, eventually: Expr.not(ready) }),
        Spec.reachable('Trigger', ready),
      ],
    });
    expect(await check(Idle())).toMatchObject({
      _tag: 'Unreachable',
      progress: [{ _tag: 'Passed', fairness: [] }],
      reachability: [{ _tag: 'Unreachable' }],
    });
  });

  it('applies fairness to each mounted action, not the union of replica actions', async () => {
    const Cluster = Spec.define('Cluster', {
      input: Schema.boolean(),
      state: {},
      parts: fair => ({
        nodes: Spec.each(
          2,
          Spec.fragment({
            state: { online: Schema.boolean() },
            rules: ({ online }) => [
              Spec.init(Expr.eq(online, false)),
              Spec.action('Toggle', {
                ...(fair && { fairness: 'weak' as const }),
                updates: [Spec.set(online, Expr.not(online))],
              }),
              Spec.eventually('Up', online),
            ],
          }),
        ),
      }),
      rules: () => [],
    });

    // One replica can toggle forever while its sibling never comes online.
    const unfair = await check(Cluster(false));
    expect(unfair.progress).toMatchObject([
      { name: 'nodes[0].Up', _tag: 'Violation', fairness: [] },
      { name: 'nodes[1].Up', _tag: 'Violation', fairness: [] },
    ]);
    const fair = await check(Cluster(true));
    expectTypeOf<Spec.ActionOf<typeof Cluster>>().toEqualTypeOf<`nodes[${number}].Toggle`>();
    const fairness = [
      { action: 'nodes[0].Toggle', kind: 'weak' },
      { action: 'nodes[1].Toggle', kind: 'weak' },
    ];
    expect(fair).toMatchObject({
      _tag: 'Passed',
      distinctStates: 4,
      progress: [
        { name: 'nodes[0].Up', _tag: 'Passed', fairness },
        { name: 'nodes[1].Up', _tag: 'Passed', fairness },
      ],
    });
  });
});
