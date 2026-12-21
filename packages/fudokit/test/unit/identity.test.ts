import { expect, it } from 'vite-plus/test';

import { Expr, Schema, Spec } from '../../src/index.ts';
import { modelOf, selectableField } from '../../src/model/builder.ts';
import type { Boundary } from '../../src/model/projection.ts';
import { instanceId } from '../../src/testing/identity.ts';
import { canonical, identity, modelEvidence, readModelEvidence } from '../../src/testing/wire.ts';
import { compile } from '../../src/tla/compile.ts';

it('binds the original argument even if decoding mutates it and rules ignore it', async () => {
  const input: Schema.Validator = {
    '~standard': {
      version: 1,
      vendor: 'test',
      validate(value) {
        if (value && typeof value === 'object' && 'id' in value) {
          value.id = null;
        }
        return { value: new Date(0) };
      },
    },
  };
  const Same = Spec.define('Same', {
    input,
    state: { count: Schema.natural() },
    rules: ({ count }) => [Spec.init(Expr.eq(count, 0))],
  });
  const built = await Spec.build(Same({ id: '01', active: false }));
  const equal = await Spec.build(Same({ active: false, id: '01' }));
  const changed = await Spec.build(Same({ id: '1', active: false }));
  expect(instanceId(built)).toBe(instanceId(equal));
  expect(instanceId(built)).not.toBe(instanceId(changed));
  const opaque = await Spec.build(Same(new Date(0)));
  expect(opaque.name).toBe('Same');
  expect(() => instanceId(opaque)).toThrow(Spec.InputError);
});

it('snapshots shared model inputs once before decoding, without expanding the JSON tree', async () => {
  const input: Schema.Validator = {
    '~standard': { version: 1, vendor: 'test', validate: () => ({ value: true }) },
  };
  const Shared = Spec.define('Shared', {
    input,
    state: { count: Schema.natural() },
    rules: ({ count }) => [Spec.init(Expr.eq(count, 0))],
  });
  let visits = 0;
  const leaf = new Proxy(
    { id: 1 },
    {
      ownKeys(target) {
        visits++;
        return Reflect.ownKeys(target);
      },
    },
  );
  type Tree = typeof leaf | [Tree, Tree];
  let graph: Tree = leaf;
  for (let i = 0; i < 10; i++) {
    graph = [graph, graph];
  }
  const built = await Spec.build(Shared(graph));
  expect(visits).toBe(1);
  const pair = await Spec.build(Shared([leaf, leaf]));
  const separate = await Spec.build(Shared([{ id: 1 }, { id: 1 }]));
  expect(instanceId(pair)).toBe(instanceId(separate));
  expect(built.name).toBe('Shared');
});

async function counter({
  cap = 5,
  initial = 0,
  guard = 2,
  delta = 1,
  terminal = 2,
  invariant = 5,
  goal = 1,
  progress = 2,
  strong = false,
  reverse = false,
} = {}) {
  const Counter = Spec.define('Counter', {
    state: { count: Schema.integer({ min: 0, max: cap }), on: Schema.boolean() },
    rules: ({ count, on }) => {
      const writes = [Spec.set(count, Expr.add(count, delta)), Spec.set(on, true)];
      return [
        Spec.init(Expr.eq(count, initial)),
        Spec.init(Expr.eq(on, false)),
        Spec.action('Add', {
          when: Expr.lt(count, guard),
          updates: reverse ? writes.reverse() : writes,
          fairness: strong ? 'strong' : 'weak',
        }),
        Spec.terminal(Expr.eq(count, terminal)),
        Spec.invariant('Limit', Expr.lte(count, invariant)),
        Spec.reachable('Goal', Expr.eq(count, goal)),
        Spec.leadsTo('Finish', { when: on, eventually: Expr.eq(count, progress) }),
      ];
    },
  });
  return Spec.build(Counter());
}

it('binds injected constants, writes, guards, domains, terminal, fairness and obligations, not emitted layout', async () => {
  const original = await counter();
  const reversed = await counter({ reverse: true });
  expect(compile(modelOf(reversed)).module).not.toBe(compile(modelOf(original)).module);
  expect(instanceId(reversed)).toBe(instanceId(original));
  for (const change of [
    { cap: 6 },
    { initial: 1 },
    { guard: 3 },
    { delta: 2 },
    { terminal: 3 },
    { invariant: 4 },
    { goal: 2 },
    { progress: 3 },
    { strong: true },
  ]) {
    expect(instanceId(await counter(change))).not.toBe(instanceId(original));
  }
});

it('hashes a deep shared predicate without expanding its tree or relying on object identities', async () => {
  const Deep = Spec.define('Deep', {
    state: { n: Schema.natural() },
    rules: ({ n }) => {
      let predicate = Expr.eq(n, 0);
      for (let i = 0; i < 10_000; i++) {
        predicate = Expr.or(predicate, predicate);
      }
      return [Spec.init(Expr.eq(n, 0)), Spec.invariant('Zero', predicate)];
    },
  });
  expect(instanceId(await Spec.build(Deep()))).toBe(instanceId(await Spec.build(Deep())));
});

const Host = Spec.fragment({
  state: { ready: Schema.boolean() },
  rules: ({ ready }) => [Spec.init(Expr.eq(ready, false)), Spec.action('Start', { updates: [Spec.set(ready, true)] })],
  expose: ({ ready }) => ({ online: Spec.read(ready) }),
});
const Fleet = Spec.define('Fleet', {
  state: { visible: Schema.boolean() },
  parts: () => ({ host: Host, nodes: Spec.each(2, Host) }),
  rules: ({ visible }) => [
    Spec.init(Expr.eq(visible, false)),
    Spec.action('Show', { updates: [Spec.set(visible, true)] }),
  ],
});

it('includes observation paths, roles, timing, payload bindings and the trusted revision', async () => {
  const built = await Spec.build(Fleet());
  const online = selectableField(built, 'host.online');
  const visible = selectableField(built, 'visible');
  if (!online || !visible) {
    throw new Error('Expected selectable fields');
  }
  const boundary: Boundary = {
    ...(await Spec.project(Fleet, { commands: ['Show'], observations: ['host.online'] }).bind(built)),
    outcomes: { Show: 'atomic' },
    hidden: ['host.Start', 'nodes[0].Start'],
    excluded: ['nodes[1].Start'],
    fields: new Map([['host.online', online]]),
    observeAt: 'outcome',
    payloads: [],
  };
  const expected = identity(built, boundary, '1');
  expect(identity(built, { ...boundary, hidden: boundary.hidden.toReversed() }, '1')).toEqual(expected);
  expect(identity(built, boundary, '2').projectionId).not.toBe(expected.projectionId);
  for (const change of [
    { fields: new Map([['host.online', visible]]) },
    { fields: new Map([['alias', online]]) },
    { observeAt: 'after' },
    { payloads: ['Show'] },
    { outcomes: { Show: ['Done'] } },
    { hidden: boundary.excluded, excluded: boundary.hidden },
  ] as const) {
    expect(identity(built, { ...boundary, ...change }, '1').projectionId).not.toBe(expected.projectionId);
  }
});

it('round-trips scoped evidence with initial and incoming steps, invalid schema values and real loop edges', async () => {
  const built = await Spec.build(Fleet());
  const state = { visible: false, host: { ready: true }, nodes: [{ ready: false }, { ready: false }] };
  const next = { action: 'nodes[1].Start', state: { ...state, nodes: [{ ready: false }, { ready: true }] } };
  const loop = { _tag: 'Cycle', action: 'host.Start', toIndex: 0 } as const;
  const evidence = modelEvidence(built, { reason: 'temporal', trace: [{ state }, next], loop });
  expect(evidence.paths).toEqual([['host', 'ready'], ['nodes', 0, 'ready'], ['nodes', 1, 'ready'], ['visible']]);
  expect(evidence.trace).toEqual([
    { state: [true, false, false, false] },
    { action: 'nodes[1].Start', state: [true, false, true, false] },
  ]);
  expect(readModelEvidence(canonical(evidence), built)).toEqual({ ...evidence, loop });
  const bad = { ...state, visible: -1 };
  const violation = modelEvidence(built, { reason: 'schema', trace: [{ state: bad }] });
  expect(readModelEvidence(canonical(violation), built).trace[0].state).toEqual([true, false, false, -1]);
  expect(() => modelEvidence(built, { witness: [{ state: bad }] })).toThrow(Spec.InputError);
  const first = evidence.trace[0];
  for (const patch of [
    { format: 'scenario/1' },
    { instanceId: 'other' },
    { paths: evidence.paths.map(path => path.map(String)) },
    { trace: [] },
    { trace: [{ ...first, action: 'host.Start' }] },
    { trace: [first, first] },
    { trace: [first, { ...first, action: 'nodes[2].Start' }] },
    { loop: { ...loop, toIndex: 2 } },
    { loop: { _tag: 'Stuttering', action: 'Show' } },
  ]) {
    expect(() => readModelEvidence({ ...evidence, ...patch }, built)).toThrow(Spec.InputError);
  }
});
