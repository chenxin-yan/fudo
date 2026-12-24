import { expect, expectTypeOf, it } from 'vite-plus/test';

import type { Checker, Loop, QueryObservation, Step } from '../../src/Checker.ts';
import { Expr, Schema, Spec } from '../../src/index.ts';
import type { Artifacts } from '../../src/tla/compile.ts';

// A checker can satisfy the wire types without satisfying this particular model.
function observation(artifacts: Artifacts): QueryObservation {
  return {
    scope: 'finite-instance',
    initialStates: 1,
    distinctStates: 2,
    generatedStates: 3,
    evidence: {
      _tag: 'Tlc',
      artifacts,
      messages: [],
      trace: undefined,
      status: 0,
      timedOut: false,
      checker: {
        release: 'test',
        jar: 'test.jar',
        sha256: '',
        version: undefined,
        jvm: '',
        command: [],
        timeoutMs: 30_000,
      },
    },
  };
}

const Replica = Spec.fragment({
  state: { online: Schema.boolean() },
  rules: ({ online }) => [
    Spec.init(online.eq(false)),
    Spec.action('Toggle', { updates: [Spec.set(online, Expr.not(online))], fairness: 'weak' }),
  ],
  expose: ({ online }) => ({ ready: Spec.read(online) }),
});
const Cluster = Spec.define('Cluster', {
  state: { phase: Schema.literals('start', 'done') },
  parts: () => ({ host: Replica, nodes: Spec.each(2, Replica) }),
  rules: ({ phase }, _, { host }) => [
    Spec.init(phase.eq('start')),
    Spec.reachable('HostReady', host.ready),
    Spec.eventually('Finished', phase.eq('done')),
  ],
});
const state = { phase: 'start', 'host.online': false, 'nodes[0].online': false, 'nodes[1].online': false };
const initial = { state };
const next = { state: { ...state, 'nodes[1].online': true }, action: 'nodes[1].Toggle' };
const cycle = { _tag: 'Cycle', action: 'nodes[1].Toggle', toIndex: 0 } as const;

function provider(trace: ReadonlyArray<Step>, loop: Loop = cycle): Checker {
  return {
    async run(artifacts) {
      const result = observation(artifacts);
      if (artifacts.temporal) {
        return { ...result, _tag: 'ViolatedProgress', trace, loop };
      }
      if (artifacts.names.invariants.NoWitness) {
        const ready = { state: { ...state, 'host.online': true }, action: 'host.Toggle' };
        return { ...result, _tag: 'ViolatedInvariant', id: 'NoWitness', trace: [initial, ready] };
      }
      return { ...result, _tag: 'Completed' };
    },
  };
}

it('never includes an invalid witness in partial evidence', async () => {
  const checker: Checker = {
    async run(artifacts) {
      if (artifacts.temporal) {
        throw new Error('must not run a later query');
      }
      return artifacts.names.invariants.NoWitness
        ? { ...observation(artifacts), _tag: 'ViolatedInvariant', id: 'NoWitness', trace: [] }
        : { ...observation(artifacts), _tag: 'Completed' };
    },
  };
  await expect(Spec.check(Cluster(), { checker })).rejects.toMatchObject({
    cause: { message: expect.stringContaining('empty trace') },
    partial: { safety: { _tag: 'Passed' }, reachability: [], progress: [] },
  });
});

it('keeps private state, witness actions, cycle names and fairness scoped to each mount', async () => {
  const report: Spec.Report<typeof Cluster> = await Spec.check(Cluster(), { checker: provider([initial, next]) });
  const [target] = report.reachability;
  if (target?._tag !== 'Reached' || report._tag !== 'Violation' || report.reason !== 'temporal') {
    throw new Error('Expected a witness and a temporal violation');
  }
  const [start, ...later] = target.witness;
  expectTypeOf(start.action).toEqualTypeOf<undefined>();
  expectTypeOf(start.state.host).toEqualTypeOf<{ readonly online: boolean }>();
  expectTypeOf(start.state.phase).toEqualTypeOf<'start' | 'done'>();
  type Action = 'host.Toggle' | `nodes[${number}].Toggle`;
  expectTypeOf<(typeof later)[number]['action']>().toEqualTypeOf<Action>();
  expect(start).not.toHaveProperty('action');
  expect(later).toMatchObject([{ action: 'host.Toggle', state: { host: { online: true } } }]);
  expectTypeOf(report.trace).toEqualTypeOf<Spec.Trace<typeof Cluster>>();
  expect(report.trace[1]).toEqual({
    action: 'nodes[1].Toggle',
    state: { phase: 'start', host: { online: false }, nodes: [{ online: false }, { online: true }] },
  });
  expect(report.loop).toEqual(cycle);
  if (report.loop._tag === 'Cycle') {
    expectTypeOf(report.loop.action).toEqualTypeOf<Action>();
  }
  const [progress] = report.progress;
  expect(report.evidence).toBe(progress?.evidence);
  expect(progress?.fairness).toEqual([
    { action: 'host.Toggle', kind: 'weak' },
    { action: 'nodes[0].Toggle', kind: 'weak' },
    { action: 'nodes[1].Toggle', kind: 'weak' },
  ]);
  expectTypeOf<NonNullable<typeof progress>['fairness'][number]['action']>().toEqualTypeOf<Action>();
});

it('keeps the offending scalar in an interrupted search without claiming it is a boolean', async () => {
  let offending = -1;
  const checker: Checker = {
    async run(artifacts) {
      const result = observation(artifacts);
      if (artifacts.names.invariants.NoWitness) {
        const invalid = { ...next, state: { ...next.state, 'nodes[1].online': offending } };
        return { ...result, _tag: 'ViolatedInvariant', id: 'TypeOK', trace: [initial, invalid] };
      }
      return { ...result, _tag: 'Completed' };
    },
  };
  const report = await Spec.check(Cluster(), { checker });
  const [target] = report.reachability;
  if (target?._tag !== 'Inconclusive' || target.stop.reason !== 'schema') {
    throw new Error('Expected a TypeOK counterexample');
  }
  const value = target.stop.trace[1]?.state.nodes[1]?.online;
  expectTypeOf(value).toEqualTypeOf<boolean | number | string | undefined>();
  expect(value).toBe(-1);
  expect(report.evidence).toBe(target.stop.evidence);

  // Even a TypeOK counterexample must carry representable scalars.
  offending = Number.NaN;
  await expect(Spec.assert(Cluster(), { checker })).rejects.toBeInstanceOf(Spec.CheckerError);
});

it('rejects bad state shapes, invalid domains and paths with missing or invented actions', async () => {
  const cases: Array<ReadonlyArray<Step>> = [
    [],
    Array<Step>(1),
    [next],
    [initial, initial],
    [initial, { ...next, action: 'nodes[2].Toggle' }],
    [{ state: { ...state, extra: true } }],
    [{ state: { ...state, phase: 'unknown' } }],
    [{ state: { ...state, 'nodes[1].online': 1 } }],
    [{ state: { phase: 'start', 'host.ready': false, 'nodes[0].online': false, 'nodes[1].online': false } }],
  ];
  for (const trace of cases) {
    await expect(Spec.check(Cluster(), { checker: provider(trace) })).rejects.toBeInstanceOf(Spec.CheckerError);
  }
});

it('rejects dangling cycle edges and stuttering that invents an action', async () => {
  for (const loop of [
    { ...cycle, action: 'Toggle' },
    { ...cycle, toIndex: -1 },
    { ...cycle, toIndex: 2 },
    { ...cycle, toIndex: 0.5 },
    { _tag: 'Stuttering' as const, action: 'host.Toggle' },
  ]) {
    await expect(Spec.check(Cluster(), { checker: provider([initial, next], loop) })).rejects.toBeInstanceOf(
      Spec.CheckerError,
    );
  }
});

it('distinguishes a pass, a missed target, deadlock and an incomplete obligation in assertions', async () => {
  const base = provider([initial, next]);
  const checker: Checker = {
    async run(artifacts, options) {
      if (artifacts.temporal) {
        return { ...observation(artifacts), _tag: 'Completed' };
      }
      return base.run(artifacts, options);
    },
  };
  await expect(Spec.assert(Cluster(), { checker })).resolves.toBeUndefined();
  const missed: Checker = { run: async artifacts => ({ ...observation(artifacts), _tag: 'Completed' }) };
  await expect(Spec.assert(Cluster(), { checker: missed })).rejects.toThrow(/Unreachable.*HostReady/u);
  const stalled: Checker = {
    async run(artifacts, options) {
      if (!artifacts.temporal && !artifacts.names.invariants.NoWitness) {
        return { ...observation(artifacts), _tag: 'Deadlock', reason: 'deadlock', trace: [initial] };
      }
      return checker.run(artifacts, options);
    },
  };
  await expect(Spec.assert(Cluster(), { checker: stalled })).rejects.toThrow(/Deadlock.*online/su);
  const timedOut: Checker = {
    async run(artifacts, options) {
      if (artifacts.temporal) {
        return { ...observation(artifacts), _tag: 'Inconclusive', reason: 'timeout' };
      }
      return checker.run(artifacts, options);
    },
  };
  await expect(Spec.assert(Cluster(), { checker: timedOut })).rejects.toThrow(/Inconclusive.*Finished.*timeout/u);
});

it('distinguishes outcomes by tag even when the provider adds a trace key to a pass or timeout', async () => {
  const checker: Checker = {
    async run(artifacts) {
      const metadata = { ...observation(artifacts), trace: undefined };
      return artifacts.names.invariants.NoWitness
        ? { ...metadata, _tag: 'Inconclusive', reason: 'timeout' }
        : { ...metadata, _tag: 'Completed' };
    },
  };
  const report = await Spec.check(Cluster(), { checker });
  expect(report).toMatchObject({ _tag: 'Inconclusive', name: 'HostReady' });
  expect(report.safety).not.toHaveProperty('trace');
  expect(report.progress[0]).not.toHaveProperty('trace');
  expect(report.reachability[0]).not.toHaveProperty('stop.trace');
  await expect(Spec.assert(Cluster(), { checker })).rejects.toThrow(/HostReady.*timeout/u);
  const safety: Checker = {
    async run(artifacts) {
      const metadata = { ...observation(artifacts), trace: undefined };
      return { ...metadata, _tag: 'Inconclusive', reason: 'timeout' };
    },
  };
  await expect(Spec.assert(Cluster(), { checker: safety })).rejects.toThrow(/safety check timed out/u);
  await expect(Spec.check(Cluster(), { checker: safety })).resolves.not.toHaveProperty('trace');
});

it.each([
  { _tag: 'Deadlock', reason: 'schema', trace: [initial] },
  { _tag: 'Inconclusive', reason: 'invalid' },
  { _tag: 'Unknown' },
])('rejects inconsistent outcomes from untyped providers: %s', async outcome => {
  const checker: Checker = {
    // @ts-expect-error simulate a JavaScript provider violating the wire contract
    run: async artifacts => ({ ...observation(artifacts), ...outcome }),
  };
  await expect(Spec.check(Cluster(), { checker })).rejects.toBeInstanceOf(Spec.CheckerError);
});

it('asserts once and attaches both the counterexample and the native evidence', async () => {
  const Counter = Spec.define('Counter', {
    state: { 'current count': Schema.natural() },
    rules: ({ 'current count': count }) => [
      Spec.init(count.eq(0)),
      Spec.action('Add', { updates: [Spec.set(count, count.add(3))] }),
      Spec.invariant('WithinLimit', count.lte(10)),
    ],
  });
  let runs = 0;
  const checker: Checker = {
    async run(artifacts) {
      runs++;
      const trace = [0, 3, 6, 9, 12].map(n => ({ state: { 'current count': n }, ...(n && { action: 'Add' }) }));
      return { ...observation(artifacts), _tag: 'ViolatedInvariant', id: 'p0_WithinLimit', trace };
    },
  };
  const result = Spec.assert(Counter(), { checker });
  await expect(result).rejects.toBeInstanceOf(Spec.VerificationError);
  await expect(result).rejects.toMatchObject({
    message: expect.stringMatching(/WithinLimit.*0 → 3 → 6 → 9 → 12/su),
    report: { property: 'WithinLimit', evidence: { artifacts: { name: 'Counter' } } },
  });
  expect(runs).toBe(1);
});
