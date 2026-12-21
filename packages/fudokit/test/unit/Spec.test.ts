import { expect, expectTypeOf, it } from 'vite-plus/test';

import { Expr, Schema, Spec } from '../../src/index.ts';
import { belongsTo, hasRootAction, modelOf, selectableField, statePath } from '../../src/model/builder.ts';
import type { Typed } from '../../src/model/builder.ts';
import { assignment, declarations } from '../../src/model/nodes.ts';

async function dataOf(instance: Spec.Instance) {
  return modelOf(await Spec.build(instance))[declarations];
}

it('builds a lazy instance afresh but reuses an explicit snapshot', async () => {
  let builds = 0;
  const Counter = Spec.define('Counter', {
    state: { count: Schema.natural() },
    rules: ({ count }, input) => {
      expectTypeOf(input).toBeUndefined();
      builds++;
      return [Spec.init(Expr.eq(count, 0))];
    },
  });
  expect(Counter.name).toBe('Counter');
  expect(Counter.inputSchema).toBeUndefined();
  expectTypeOf(Counter).parameters.toEqualTypeOf<[]>();
  const item = Counter();
  expect(builds).toBe(0);
  const first = await Spec.build(item);
  const second = await Spec.build(item);
  expect(first.name).toBe('Counter');
  expect(modelOf(second)[declarations].states[0]).not.toBe(modelOf(first)[declarations].states[0]);
  expect(await Spec.build(first)).toBe(first);
  expect(builds).toBe(2);
  expect(Object.isFrozen(first)).toBe(true);
});

it('decodes encoded input once per build before evaluating rules', async () => {
  let calls = 0;
  const input = {
    '~standard': {
      version: 1 as const,
      vendor: 'test',
      types: { input: '', output: 0 },
      validate(value: unknown) {
        calls++;
        return Promise.resolve(
          typeof value === 'string' && /^\d+$/u.test(value)
            ? { value: Number(value) }
            : { issues: [{ message: 'Expected digits' }] },
        );
      },
    },
  };
  const Counter = Spec.define('Counter', {
    input,
    state: { count: Schema.natural() },
    rules: ({ count }, n) => [Spec.init(Expr.eq(count, n))],
  });
  expect(Counter.inputSchema).toBe(input);
  expectTypeOf(Counter).parameter(0).toEqualTypeOf<string>();
  const item = Counter('3');
  expect(calls).toBe(0);
  const built = await Spec.build(item);
  expect((await dataOf(built)).init).toMatchObject([{ right: 3 }]);
  expect(calls).toBe(1);
  await expect(Spec.build(Counter('bad'))).rejects.toBeInstanceOf(Spec.InputError);
  expect(calls).toBe(2);
});

it('stops waiting for an interrupted validator without starting model construction', async () => {
  const pending = Promise.withResolvers<{ value: boolean }>();
  const controller = new AbortController();
  const reason = new Error('cancelled');
  let builds = 0;
  const Paused = Spec.define('Paused', {
    input: { '~standard': { version: 1, vendor: 'test', validate: () => pending.promise } },
    state: {},
    rules: () => {
      builds++;
      return [];
    },
  });
  const task = Spec.build(Paused(true), { signal: controller.signal });
  controller.abort(reason);
  await expect(task).rejects.toBe(reason);
  pending.reject(new Error('late failure'));
  await expect(Spec.build(Paused(true), { signal: controller.signal })).rejects.toBe(reason);
  expect(builds).toBe(0);
});

it('captures field definitions, predicates and updates before callers reuse their objects', async () => {
  const state = { count: Schema.natural() };
  const Counter = Spec.define('Counter', {
    input: Schema.struct({ limit: Schema.natural() }),
    state,
    rules: ({ count }, { limit }) => {
      const updates = [Spec.set(count, Expr.add(count, 1))];
      const increment = Spec.action('Increment', { when: Expr.lt(count, limit), updates });
      updates[0] = Spec.set(count, 0);
      return [
        Spec.init(Expr.eq(count, 0)),
        increment,
        Spec.action('Reset', { when: Expr.eq(count, limit), updates }),
        Spec.invariant('WithinLimit', Expr.lte(count, limit)),
      ];
    },
  });
  state.count = Schema.integer({ min: 5 });
  const model = modelOf(await Spec.build(Counter({ limit: 10 })));
  const data = model[declarations];
  expect(data.init).toEqual([{ _tag: 'Eq', left: data.states[0], right: 0 }]);
  expect(data.actions.map(action => action.name)).toEqual(['Increment', 'Reset']);
  const increment = data.actions[0]?.updates[0]?.[assignment];
  expect(increment?.value).toEqual({ _tag: 'Add', left: increment?.target, right: 1 });
  expect(data.actions[1]?.updates[0]?.[assignment].value).toBe(0);
  expect(data.invariants).toEqual([
    { name: 'WithinLimit', predicate: { _tag: 'Lte', left: increment?.target, right: 10 } },
  ]);
  expect(Object.isFrozen(model)).toBe(true);
  expect(Object.isFrozen(data.actions)).toBe(true);
  expect(Object.isFrozen(data.actions[0]?.updates)).toBe(true);
});

it('keeps the validated assignment even for copied updates and actions', async () => {
  const writes: Array<Spec.Update> = [];
  const Counter = Spec.define('Counter', {
    state: { n: Schema.integer() },
    rules: ({ n }) => {
      const write = { ...Spec.set(n, 1) };
      const one = Spec.action('One', { updates: [write] });
      Object.assign(write, Spec.set(n, 2));
      writes.push(write);
      const two = { ...Spec.action('Two', { updates: writes }), updates: writes };
      return [Spec.init(Expr.eq(n, 0)), one, two];
    },
  });
  const { actions } = await dataOf(Counter());
  writes.length = 0;
  expect(actions.map(action => action.updates[0]?.[assignment].value)).toEqual([1, 2]);
});

const Store = Spec.fragment({
  state: { saved: Schema.natural() },
  rules: ({ saved }) => [
    Spec.init(Expr.eq(saved, 0)),
    Spec.action('Reset', { fairness: 'weak', updates: [Spec.set(saved, 0)] }),
  ],
  expose: ({ saved }) => ({ count: Spec.read(saved), save: (value: Expr.Operand<number>) => Spec.set(saved, value) }),
});

it('combines private operations from independent owners in one simultaneous root action', async () => {
  const Pair = Spec.define('Pair', {
    state: { done: Schema.boolean() },
    parts: () => ({ left: Store, right: Store }),
    rules: ({ done }, _, { left, right }) => [
      Spec.init(Expr.eq(done, false)),
      Spec.action('Swap', { updates: [left.save(right.count), right.save(left.count), Spec.set(done, true)] }),
    ],
  });
  expectTypeOf<Spec.ActionOf<typeof Pair>>().toEqualTypeOf<'Swap' | 'left.Reset' | 'right.Reset'>();
  expectTypeOf<Spec.StateOf<typeof Pair>['left']>().toEqualTypeOf<{ readonly saved: number }>();
  const pair = await Spec.build(Pair());
  const { states, actions } = modelOf(pair)[declarations];
  expect(states.map(statePath)).toEqual([['done'], ['left', 'saved'], ['right', 'saved']]);
  expect(actions[2]?.updates.map(write => write[assignment])).toEqual([
    { target: states[1], value: states[2] },
    { target: states[2], value: states[1] },
    { target: states[0], value: true },
  ]);
  expect(hasRootAction(pair, 'Swap')).toBe(true);
  expect(hasRootAction(pair, 'left.Reset')).toBe(false);
  expect(selectableField(pair, 'left.count')).toBe(states[1]);
  expect(selectableField(pair, 'left.saved')).toBeUndefined();
  expect(selectableField(pair, 'right.save')).toBeUndefined();
  expect(selectableField(pair, 'done')).toBe(states[0]);
  expect(belongsTo(pair, Pair)).toBe(true);
  expect(belongsTo(pair, Spec.define('Pair', { state: {}, rules: () => [] }))).toBe(false);
});

it('isolates dynamic groups across concurrent builds and preserves per-member fairness', async () => {
  const Cluster = Spec.define('Cluster', {
    input: Schema.struct({ replicas: Schema.natural() }),
    state: {},
    parts: ({ replicas }) => ({ nodes: Spec.each(replicas, Store) }),
    rules: (_, __, { nodes }) =>
      nodes.map((part, index) => Spec.invariant('Nonnegative ' + index, Expr.gte(part.count, 0))),
  });
  expectTypeOf<Spec.StateOf<typeof Cluster>['nodes']>().toEqualTypeOf<ReadonlyArray<{ readonly saved: number }>>();
  expectTypeOf<Spec.ActionOf<typeof Cluster>>().toEqualTypeOf<`nodes[${number}].Reset`>();
  const [small, large] = await Promise.all([dataOf(Cluster({ replicas: 2 })), dataOf(Cluster({ replicas: 65 }))]);
  expect(small.actions).toMatchObject([
    { name: 'nodes[0].Reset', fairness: 'weak' },
    { name: 'nodes[1].Reset', fairness: 'weak' },
  ]);
  expect(small.states.map(statePath)).toEqual([
    ['nodes', 0, 'saved'],
    ['nodes', 1, 'saved'],
  ]);
  expect(large.states[0]).not.toBe(small.states[0]);
  expect(large.actions[64]?.updates[0]?.[assignment].target).toBe(large.states[64]);
  expect(large.invariants).toHaveLength(65);
});

it.each([0, -1, 1.5, Number.NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])(
  'rejects invalid group size %s',
  async count => {
    const Group = Spec.define('Group', {
      state: {},
      parts: () => ({ nodes: Spec.each(count, Store) }),
      rules: () => [],
    });
    await expect(Spec.build(Group())).rejects.toMatchObject({ _tag: 'InvalidModel', path: 'nodes' });
  },
);

it('rejects duplicate writes to one private field, not equal local names in different parts', async () => {
  const Duplicate = Spec.define('Duplicate', {
    state: {},
    parts: () => ({ store: Store }),
    rules: (_, __, { store }) => [Spec.action('Save', { updates: [store.save(1), store.save(2)] })],
  });
  await expect(Spec.build(Duplicate())).rejects.toMatchObject({
    path: 'actions.Save.updates[1].target',
    message: expect.stringContaining('store.saved'),
  });
});

it('rejects a stale read view in a repeated part even when no rule references it', async () => {
  let previous: Spec.Read<boolean> | undefined;
  const Toggle = Spec.fragment({
    state: { on: Schema.boolean() },
    rules: ({ on }) => [Spec.init(Expr.eq(on, false))],
    expose: ({ on }) => ({ enabled: (previous ??= Spec.read(on)) }),
  });
  const Group = Spec.define('Group', { state: {}, parts: () => ({ nodes: Spec.each(2, Toggle) }), rules: () => [] });
  await expect(Spec.build(Group())).rejects.toMatchObject({ _tag: 'InvalidModel', path: 'nodes[1].enabled' });
});

it('rejects a private operation that writes a sibling mount instead of its own state', async () => {
  let first: Spec.State<boolean> | undefined;
  const Toggle = Spec.fragment({
    state: { on: Schema.boolean() },
    rules: ({ on }) => [Spec.init(Expr.eq(on, false))],
    expose: ({ on }) => {
      const target = (first ??= on);
      return { enable: () => Spec.set(target, true) };
    },
  });
  const Pair = Spec.define('Pair', {
    state: {},
    parts: () => ({ left: Toggle, right: Toggle }),
    rules: (_, __, { right }) => [Spec.action('Enable', { updates: [right.enable()] })],
  });
  await expect(Spec.build(Pair())).rejects.toMatchObject({ _tag: 'InvalidModel', path: 'right.enable' });
});

it('restricts terminal conditions to one declaration at the root', async () => {
  const Halt = Spec.fragment({
    state: { done: Schema.boolean() },
    rules: ({ done }) => [Spec.init(Expr.eq(done, false)), Spec.terminal(done)],
  });
  const Nested = Spec.define('Nested', { state: {}, parts: () => ({ halt: Halt }), rules: () => [] });
  const Twice = Spec.define('Twice', {
    state: { done: Schema.boolean() },
    rules: ({ done }) => [Spec.init(Expr.eq(done, false)), Spec.terminal(done), Spec.terminal(Expr.not(done))],
  });
  for (const item of [Nested(), Twice()]) {
    await expect(Spec.build(item)).rejects.toMatchObject({ _tag: 'InvalidModel', path: 'terminal' });
  }
});

it.each(['target', 'value.left'])('rejects prior-build references at the update %s', async location => {
  let previous: Spec.State<number> | undefined;
  const Counter = Spec.define('Counter', {
    state: { count: Schema.integer() },
    rules: ({ count }) => {
      const old = previous ?? count;
      previous = count;
      const target = location === 'target' ? old : count;
      const value = Expr.add(location === 'value.left' ? old : count, 1);
      return [Spec.init(Expr.eq(count, 0)), Spec.action('Increment', { updates: [Spec.set(target, value)] })];
    },
  });
  const item = Counter();
  await Spec.build(item);
  await expect(Spec.build(item)).rejects.toMatchObject({
    _tag: 'InvalidModel',
    path: `actions.Increment.updates[0].${location}`,
  });
});

it('retains literal domains and the left operand in pipes', async () => {
  const Phases = Spec.define('Phases', {
    state: { phase: Schema.literals('ready', 'down'), count: Schema.natural() },
    rules: ({ phase, count }) => {
      const ready = phase.pipe(Expr.eq('ready'));
      expect(ready).toEqual(Expr.eq(phase, 'ready'));
      expect(count.pipe(Expr.sub(3))).toEqual(Expr.sub(count, 3));
      expectTypeOf<Readonly<typeof phase>>().not.toExtend<Spec.State<string>>();
      expectTypeOf(phase).toEqualTypeOf<Spec.State<'ready' | 'down', 'phase'>>();
      expectTypeOf(ready).not.toExtend<Parameters<typeof Expr.add>[0]>();
      expectTypeOf<boolean>().not.toExtend<Parameters<typeof Spec.init>[0]>();
      expectTypeOf<boolean | number>().not.toExtend<Spec.ActionOptions['when']>();
      expectTypeOf<'redy'>().not.toExtend<Parameters<typeof Spec.set<'ready' | 'down'>>[1]>();
      expectTypeOf(Spec.read(phase)).not.toExtend<Spec.State<'ready' | 'down'>>();
      return [Spec.init(ready), Spec.init(Expr.eq(count, 0))];
    },
  });
  expect((await dataOf(Phases())).init).toHaveLength(2);
});

it('only promises actions and fields present across conditional rule lists and parts', async () => {
  const Conditional = Spec.define('Conditional', {
    input: Schema.boolean(),
    state: { n: Schema.natural() },
    parts: enabled => (enabled ? { store: Store } : {}),
    rules: ({ n }, enabled) => {
      const start = Spec.init(Expr.eq(n, 0));
      const stay = Spec.action('Stay', { updates: [Spec.set(n, n)] });
      return enabled ? [start, stay, Spec.action('Reset', { updates: [Spec.set(n, 0)] })] : [stay, start];
    },
  });
  type Metadata = typeof Conditional extends Typed<infer M> ? M : never;
  expectTypeOf<Metadata['commands']>().toEqualTypeOf<'Stay'>();
  expectTypeOf<keyof Metadata['observations']>().toEqualTypeOf<'n'>();
  expectTypeOf<Spec.ActionOf<typeof Conditional>>().toEqualTypeOf<'Stay' | 'Reset' | 'store.Reset'>();
  expect(selectableField(await Spec.build(Conditional(false)), 'store.count')).toBeUndefined();
});

it('rejects empty models, empty fragments, scope collisions and ambiguous declarations', async () => {
  const Empty = Spec.define('Empty', { state: {}, rules: () => [] });
  const EmptyPart = Spec.fragment({ state: {}, rules: () => [] });
  const Nested = Spec.define('Nested', {
    state: { n: Schema.integer() },
    parts: () => ({ empty: EmptyPart }),
    rules: () => [],
  });
  const Collision = Spec.define('Collision', {
    state: { n: Schema.integer() },
    parts: () => ({ n: Store }),
    rules: () => [],
  });
  const Ambiguous = Spec.define('Ambiguous', { state: { 'store.saved': Schema.integer() }, rules: () => [] });
  await expect(Spec.build(Empty())).rejects.toMatchObject({ _tag: 'InvalidModel', path: 'states' });
  await expect(Spec.build(Nested())).rejects.toMatchObject({ path: 'states.empty' });
  await expect(Spec.build(Collision())).rejects.toMatchObject({ path: 'parts.n' });
  await expect(Spec.build(Ambiguous())).rejects.toMatchObject({ path: 'states.store.saved' });
});

it('does not retain a caller-owned range object in the model', async () => {
  const bounds = { ...Expr.range(0, 10) };
  const Bounds = Spec.define('Bounds', {
    state: { n: Schema.natural() },
    rules: ({ n }) => [Spec.init(Expr.inSet(n, bounds))],
  });
  const data = await dataOf(Bounds());
  Object.assign(bounds, Expr.range(0, 20));
  expect(data.init).toMatchObject([{ set: { from: 0, to: 10 } }]);
});

it('validates deep predicates with shared subexpressions without recursive expansion', async () => {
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
  expect((await dataOf(Deep())).invariants).toHaveLength(1);
});

it.each([
  ['empty', 'actions.Move.updates'],
  ['duplicate', 'actions.Move.updates[1].target'],
  ['fairness', 'actions.Move.fairness'],
])('rejects invalid updates or fairness: %s', async (kind, path) => {
  const Move = Spec.define('Move', {
    state: { x: Schema.integer() },
    rules: ({ x }) => {
      const options = { updates: kind === 'empty' ? [] : [Spec.set(x, 1)] };
      if (kind === 'fairness') {
        Object.assign(options, { fairness: 'none' });
      } else if (kind === 'duplicate') {
        options.updates.push(Spec.set(x, 2));
      }
      return [Spec.init(Expr.eq(x, 0)), Spec.action('Move', options)];
    },
  });
  await expect(Spec.build(Move())).rejects.toMatchObject({ _tag: 'InvalidModel', path });
});
