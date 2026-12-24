import { expect, it } from 'vite-plus/test';

import { Spec, Schema, Expr } from '../../src/index.ts';

it('rejects symbol declarations instead of skipping a fragment or field', async () => {
  const id = Symbol('store');
  const part = Spec.fragment({
    state: { saved: Schema.boolean() },
    rules: ({ saved }) => [Spec.init(saved.eq(false)), Spec.invariant('Impossible', saved)],
  });
  const root = Spec.define('Symbol', {
    state: { ok: Schema.boolean() },
    parts: () => ({ [id]: part }),
    rules: ({ ok }) => [Spec.init(ok.eq(true))],
  });
  await expect(Spec.build(root())).rejects.toThrow(/symbol/iu);
  const state = { ok: Schema.boolean(), [id]: Schema.boolean() };
  expect(() => Spec.define('Symbol', { state, rules: () => [] })).toThrow(/symbol/iu);
  const hidden = Object.defineProperty({ ok: Schema.boolean() }, 'ghost', { value: Schema.boolean() });
  expect(() => Spec.fragment({ state: hidden, rules: () => [] })).toThrow(/hidden/u);
});

it('rejects inherited mounts and explicitly undefined entries rather than dropping a rule', async () => {
  const Part = Spec.fragment({ state: { on: Schema.boolean() }, rules: ({ on }) => [Spec.init(on.eq(true))] });
  for (const entry of [{ __proto__: Part }, { store: undefined }]) {
    const M = Spec.define('Model', {
      state: { flag: Schema.boolean() },
      parts: () => entry,
      rules: ({ flag }) => [Spec.init(flag.eq(false))],
    });
    await expect(Spec.build(M())).rejects.toThrow(/parts/u);
  }
});

it('does not treat inherited properties as present optional mounts', async () => {
  const Part = Spec.fragment({
    state: { on: Schema.boolean() },
    rules: ({ on }) => [Spec.init(on.eq(true))],
    expose: ({ on }) => ({ reset: () => Spec.set(on, false) }),
  });
  const M = Spec.define('Model', {
    input: Schema.boolean(),
    state: { flag: Schema.boolean() },
    parts: enabled => ({ ...(enabled && { toString: Part }) }),
    rules: ({ flag }, _, { toString: store }) => [
      Spec.init(flag.eq(false)),
      ...(store ? [Spec.action('Reset', { updates: [store.reset()] })] : []),
    ],
  });
  await expect(Spec.build(M(false))).resolves.toMatchObject({ name: 'Model' });
  await expect(Spec.build(M(true))).resolves.toMatchObject({ name: 'Model' });
});

it('rejects a misspelled guard even on a spread copy of an action', async () => {
  const Model = Spec.define('Typo', {
    state: { on: Schema.boolean() },
    rules: ({ on }) => [Spec.init(on.eq(false)), { ...Spec.action('Go', { updates: [Spec.set(on, on)] }), whne: on }],
  });
  await expect(Spec.build(Model())).rejects.toMatchObject({ _tag: 'InvalidModel', path: 'actions.Go.whne' });
});

it('cannot redirect a read by reusing a mutable copy for another mount', async () => {
  let shared: Spec.Read<boolean> | undefined;
  const Child = Spec.fragment({
    state: { on: Schema.boolean() },
    rules: ({ on }) => [Spec.init(on.eq(false))],
    expose: ({ on }) => {
      shared = shared ? Object.assign(shared, Spec.read(on)) : { ...Spec.read(on) };
      return { on: shared };
    },
  });
  const Pair = Spec.define('Pair', {
    state: {},
    parts: () => ({ left: Child, right: Child }),
    rules: (_, __, { left }) => [Spec.invariant('Left', left.on)],
  });
  await expect(Spec.build(Pair())).rejects.toMatchObject({ _tag: 'InvalidModel', path: 'left.on' });
});

it('rejects a sibling read hidden inside a fragment predicate', async () => {
  let first: Spec.State<boolean> | undefined;
  const Child = Spec.fragment({
    state: { on: Schema.boolean() },
    rules: ({ on }) => [Spec.init(on.eq(true)), Spec.invariant('Own', Expr.not((first ??= on)))],
  });
  const M = Spec.define('M', { state: {}, parts: () => ({ nodes: Spec.each(2, Child) }), rules: () => [] });
  await expect(Spec.build(M())).rejects.toThrow(/another fragment/u);
});

it('rejects operations and updates with attached guards instead of dropping them', async () => {
  for (const decorate of ['operation', 'update']) {
    const Gate = Spec.fragment({
      state: { ready: Schema.boolean() },
      rules: ({ ready }) => [Spec.init(ready.eq(false))],
      expose: ({ ready }) => ({
        close:
          decorate === 'operation'
            ? Object.assign(() => Spec.set(ready, false), { when: ready })
            : () => ({ ...Spec.set(ready, false), when: Spec.read(ready) }),
      }),
    });
    const Model = Spec.define('Gate', {
      state: {},
      parts: () => ({ gate: Gate }),
      rules: (_, __, { gate }) => [Spec.action('Close', { updates: [gate.close()] })],
    });
    await expect(Spec.build(Model())).rejects.toMatchObject({ _tag: 'InvalidModel', path: 'gate.close' });
  }
});

it('rejects a parent write made directly with a leaked private handle', async () => {
  let leaked: Spec.State<boolean>;
  const Gate = Spec.fragment({
    state: { ready: Schema.boolean() },
    rules: ({ ready }) => {
      leaked = ready;
      return [Spec.init(ready.eq(false))];
    },
    expose: ({ ready }) => ({ close: () => Spec.set(ready, false) }),
  });
  const Model = Spec.define('Gate', {
    state: {},
    parts: () => ({ gate: Gate }),
    rules: (_, __, { gate }) => [
      Spec.action('Close', { updates: [gate.close()] }),
      Spec.action('Open', { updates: [Spec.set(leaked, true)] }),
    ],
  });
  await expect(Spec.build(Model())).rejects.toThrow(/Open.*private state/u);
});

it('rejects unknown rule kinds instead of compiling stabilization', async () => {
  const M = Spec.define('Model', {
    state: { on: Schema.boolean() },
    // @ts-expect-error unknown rule from JavaScript
    rules: ({ on }) => [Spec.init(on.eq(true)), { kind: 'other', name: 'Other', predicate: on }],
  });
  await expect(Spec.build(M())).rejects.toThrow(/Unknown rule/u);
});

it('rejects sibling writes from a fragment-local action', async () => {
  let first: Spec.State<boolean> | undefined;
  const Node = Spec.fragment({
    state: { on: Schema.boolean() },
    rules: ({ on }) => {
      first ??= on;
      return [Spec.init(on.eq(false)), Spec.action('Enable', { updates: [Spec.set(first, true)] })];
    },
  });
  const Model = Spec.define('Model', { state: {}, parts: () => ({ nodes: Spec.each(2, Node) }), rules: () => [] });
  await expect(Spec.build(Model())).rejects.toThrow(/nodes\[1\].Enable/u);
});

it('rejects a frozen read carrying a private write handle before the parent runs', async () => {
  const Store = Spec.fragment({
    state: { saved: Schema.boolean() },
    rules: ({ saved }) => [Spec.init(saved.eq(false))],
    expose: ({ saved }) => ({ saved: Object.freeze({ ...Spec.read(saved), ...saved }) }),
  });
  const Model = Spec.define('Mixed', {
    state: {},
    parts: () => ({ store: Store }),
    rules: (_, __, { store }) => [Spec.action('Overwrite', { updates: [Spec.set(store.saved, true)] })],
  });
  await expect(Spec.build(Model())).rejects.toMatchObject({ _tag: 'InvalidModel', path: 'store.saved' });
});

it('does not grant write access by copying a state marker onto a read view', async () => {
  const Child = Spec.fragment({
    state: { n: Schema.natural() },
    rules: ({ n }) => [Spec.init(n.eq(0))],
    expose: ({ n }) => ({ n: Spec.read(n) }),
  });
  const Model = Spec.define('Model', {
    state: { own: Schema.natural() },
    parts: () => ({ child: Child }),
    rules: ({ own }, _, { child }) => [
      Spec.init(own.eq(0)),
      Spec.action('Change', { updates: [Spec.set(Object.assign({}, own, child.n), 42)] }),
    ],
  });
  await expect(Spec.build(Model())).rejects.toThrow(/writable/u);
});

it('preserves the receiver when forwarding operations on exposed views', async () => {
  const Store = Spec.fragment({
    state: { on: Schema.boolean() },
    rules: ({ on }) => [Spec.init(on.eq(false))],
    expose: ({ on }) => ({
      save: () => Spec.set(on, true),
      complete(): Spec.Update {
        return this.save();
      },
    }),
  });
  const Model = Spec.define('Model', {
    state: {},
    parts: () => ({ store: Store }),
    rules: (_, __, { store }) => [Spec.action('Save', { updates: [store.complete()] })],
  });
  await expect(Spec.build(Model())).resolves.toMatchObject({ name: 'Model' });
});
