import { expect, expectTypeOf, it } from 'vite-plus/test';

import { Expr, Schema, Spec } from '../../src/index.ts';
import { conformance, limitQuery } from './providers.ts';

const Counter = Spec.define('Counter', {
  input: Schema.boolean(),
  state: { n: Schema.natural() },
  rules: ({ n }, unsafe) => [
    Spec.init(Expr.eq(n, 0)),
    Spec.action('Inc', { when: Expr.lt(n, 2), updates: [Spec.set(n, Expr.add(n, 1))] }),
    Spec.terminal(Expr.eq(n, 2)),
    ...(unsafe
      ? [
          Spec.reachable('Enabled', Expr.gt(2, 0)),
          Spec.reachable('one', Expr.eq(n, 1)),
          Spec.invariant('BelowTwo', Expr.lt(n, 2)),
        ]
      : [0, 1, 2, 3].map(target => Spec.reachable('visit ' + target, Expr.eq(n, target)))),
  ],
});

conformance('reachability', (check, checker) => {
  it('reports independent witnesses and proves absence only after completion', async () => {
    const report = await check(Counter(false));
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
    expect(await check(Counter(true))).toMatchObject({
      _tag: 'Violation',
      property: 'BelowTwo',
      reachability: [
        { name: 'Enabled', _tag: 'Reached', witness: [{ state: { n: 0 } }] },
        { name: 'one', _tag: 'Reached' },
      ],
    });
    expect(await check(Counter(true), { timeoutMs: 1 })).toMatchObject({
      _tag: 'Inconclusive',
      reachability: [{ _tag: 'Inconclusive' }, { _tag: 'Inconclusive' }],
    });
  });

  it('keeps a deadlock and a witness on a different branch', async () => {
    const Fork = Spec.define('Fork', {
      state: { n: Schema.natural() },
      rules: ({ n }) => [
        Spec.init(Expr.eq(n, 0)),
        Spec.action('Stall', { when: Expr.eq(n, 0), updates: [Spec.set(n, 1)] }),
        Spec.action('Continue', { when: Expr.eq(n, 0), updates: [Spec.set(n, 2)] }),
        Spec.action('Finish', { when: Expr.eq(n, 2), updates: [Spec.set(n, 3)] }),
        Spec.reachable('Finish', Expr.eq(n, 3)),
        Spec.reachable('Beyond', Expr.eq(n, 4)),
      ],
    });
    expect(await check(Fork())).toMatchObject({
      _tag: 'Deadlock',
      reachability: [
        { _tag: 'Reached', witness: [{ state: { n: 0 } }, { action: 'Continue' }, { action: 'Finish' }] },
        { _tag: 'Unreachable' },
      ],
    });
  });

  it('does not let terminal overlap stop a witness search', async () => {
    const Early = Spec.define('Early', {
      state: { n: Schema.natural() },
      rules: ({ n }) => [
        Spec.init(Expr.eq(n, 0)),
        Spec.action('Inc', { when: Expr.lt(n, 2), updates: [Spec.set(n, Expr.add(n, 1))] }),
        Spec.terminal(Expr.eq(n, 1)),
        Spec.reachable('Two', Expr.eq(n, 2)),
      ],
    });
    const report = await check(Early());
    expectTypeOf<'witness'>().not.toExtend<Spec.Report<typeof Early>['reason']>();
    expect(report).toMatchObject({
      _tag: 'Violation',
      reason: 'terminal-overlap',
      reachability: [{ _tag: 'Reached', witness: [{ state: { n: 0 } }, { state: { n: 1 } }, { state: { n: 2 } }] }],
    });
  });

  it('explains an incomplete witness search without masking the safety failure', async () => {
    const Balance = Spec.define('Balance', {
      state: { n: Schema.natural() },
      rules: ({ n }) => [
        Spec.init(Expr.eq(n, 0)),
        Spec.action('Debit', { updates: [Spec.set(n, Expr.sub(n, 1))] }),
        Spec.invariant('Positive', Expr.gt(n, 0)),
        Spec.reachable('Surplus', Expr.gt(n, 1)),
      ],
    });
    const report = await check(Balance());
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
    const Targets = Spec.define('Targets', {
      input: Schema.boolean(),
      state: { n: Schema.integer() },
      rules: ({ n }, includeMisses) => [
        Spec.init(Expr.eq(n, 0)),
        Spec.action('Stay', { updates: [Spec.set(n, n)] }),
        Spec.reachable('slow', Expr.eq(n, 0)),
        ...(includeMisses ? [Spec.reachable('one', Expr.eq(n, 1)), Spec.reachable('two', Expr.eq(n, 2))] : []),
      ],
    });
    const limited = limitQuery(checker, artifacts => artifacts.names.invariants.NoWitness === 'slow');
    const report = await limited(Targets(true));
    expect(report).toMatchObject({
      _tag: 'Unreachable',
      targets: ['one', 'two'],
      safety: { _tag: 'Passed' },
      reachability: [{ _tag: 'Inconclusive' }, { _tag: 'Unreachable' }, { _tag: 'Unreachable' }],
    });
    expect(report).not.toHaveProperty('name');
    expect(report.evidence).toBe(report.reachability[1]?.evidence);
    const incomplete = await limited(Targets(false));
    expect(incomplete).toMatchObject({ _tag: 'Inconclusive', reason: 'incomplete-obligation', name: 'slow' });
    expect(incomplete.evidence).toBe(incomplete.reachability[0]?.evidence);
    expect(incomplete.reachability[0]).toMatchObject({ stop: { _tag: 'Inconclusive', reason: 'timeout' } });
  });

  it('distinguishes a computed mount from a root scalar when iterating a witness', async () => {
    const Store = Spec.fragment({
      state: { saved: Schema.boolean() },
      rules: ({ saved }) => [Spec.init(Expr.eq(saved, false))],
    });
    const Model = Spec.define('Mixed', {
      input: Schema.literals('store', 'cache'),
      state: { ready: Schema.boolean() },
      parts: name => ({ [name]: Store }),
      rules: ({ ready }) => [Spec.init(Expr.eq(ready, true)), Spec.terminal(ready), Spec.reachable('Ready', ready)],
    });
    const [target] = (await check(Model('store'))).reachability;
    if (target?._tag !== 'Reached') {
      throw new Error('Expected an initial witness');
    }
    const state = target.witness[0].state;
    expectTypeOf(state.ready).toBeBoolean();
    expect(state).toEqual({ ready: true, store: { saved: false } });
    for (const key of Object.keys(state)) {
      const value = state[key];
      expectTypeOf(value).toEqualTypeOf<boolean | { readonly saved: boolean } | undefined>();
      expect(typeof value === 'object' ? value.saved : value).toBe(key === 'ready');
    }
  });

  it('does not invent an optional mount from the object prototype in a witness', async () => {
    const Store = Spec.fragment({
      state: { on: Schema.boolean() },
      rules: ({ on }) => [Spec.init(Expr.eq(on, false))],
    });
    const Model = Spec.define('Optional', {
      input: Schema.boolean(),
      state: { ready: Schema.boolean() },
      parts: enabled => ({ ...(enabled && { toString: Store }) }),
      rules: ({ ready }) => [Spec.init(Expr.eq(ready, true)), Spec.terminal(ready), Spec.reachable('Ready', ready)],
    });
    for (const enabled of [false, true]) {
      const [target] = (await check(Model(enabled))).reachability;
      if (target?._tag !== 'Reached') {
        throw new Error('Expected an initial witness');
      }
      const state = target.witness[0].state;
      expect(Object.hasOwn(state, 'toString')).toBe(enabled);
      expect(state.toString).toEqual(enabled ? { on: false } : undefined);
      expect(Object.isFrozen(state)).toBe(true);
    }
  });

  it('keeps repeated scopes distinct in witnesses, including unexposed state and incoming actions', async () => {
    const Replica = Spec.fragment({
      state: { saved: Schema.boolean() },
      rules: ({ saved }) => [
        Spec.init(Expr.eq(saved, false)),
        Spec.action('Save', { updates: [Spec.set(saved, true)] }),
        Spec.reachable('Saved', saved),
      ],
    });
    const Cluster = Spec.define('Cluster', {
      input: Schema.natural(),
      state: {},
      parts: count => ({ nodes: Spec.each(count, Replica) }),
      rules: () => [],
    });
    const report = await check(Cluster(2));
    expect(report).toMatchObject({ _tag: 'Passed', distinctStates: 4 });
    const initial = { state: { nodes: [{ saved: false }, { saved: false }] } };
    expect(report.reachability).toMatchObject([
      {
        name: 'nodes[0].Saved',
        _tag: 'Reached',
        witness: [initial, { action: 'nodes[0].Save', state: { nodes: [{ saved: true }, { saved: false }] } }],
      },
      {
        name: 'nodes[1].Saved',
        _tag: 'Reached',
        witness: [initial, { action: 'nodes[1].Save', state: { nodes: [{ saved: false }, { saved: true }] } }],
      },
    ]);
    const second = report.reachability[1];
    if (second?._tag !== 'Reached') {
      throw new Error('Expected a witness for the second replica');
    }
    expectTypeOf(second.witness[0].state.nodes[1]?.saved).toEqualTypeOf<boolean | undefined>();
    expectTypeOf(second.witness[1]?.action).toEqualTypeOf<`nodes[${number}].Save` | undefined>();
  });
});
