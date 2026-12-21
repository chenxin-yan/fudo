import { expect, it } from 'vite-plus/test';

import { Spec, Schema, Expr } from '../../src/index.ts';

it('rejects symbol declarations instead of skipping a fragment or field', async () => {
  const id = Symbol('store');
  const part = Spec.fragment({
    state: { saved: Schema.boolean() },
    rules: ({ saved }) => [Spec.init(Expr.eq(saved, false)), Spec.invariant('Impossible', saved)],
  });
  const root = Spec.define('Symbol', {
    state: { ok: Schema.boolean() },
    parts: () => ({ [id]: part }),
    rules: ({ ok }) => [Spec.init(Expr.eq(ok, true))],
  });
  await expect(Spec.build(root())).rejects.toThrow(/symbol/iu);
  const state = { ok: Schema.boolean(), [id]: Schema.boolean() };
  expect(() => Spec.define('Symbol', { state, rules: () => [] })).toThrow(/symbol/iu);
  const hidden = Object.defineProperty({ ok: Schema.boolean() }, 'ghost', { value: Schema.boolean() });
  expect(() => Spec.fragment({ state: hidden, rules: () => [] })).toThrow(/hidden/u);
});

it('rejects sibling writes from a fragment-local action', async () => {
  let first: Spec.State<boolean> | undefined;
  const Node = Spec.fragment({
    state: { on: Schema.boolean() },
    rules: ({ on }) => {
      first ??= on;
      return [Spec.init(Expr.eq(on, false)), Spec.action('Enable', { updates: [Spec.set(first, true)] })];
    },
  });
  const Model = Spec.define('Model', { state: {}, parts: () => ({ nodes: Spec.each(2, Node) }), rules: () => [] });
  await expect(Spec.build(Model())).rejects.toThrow(/nodes\[1\].Enable/u);
});

it('does not grant write access by copying a state marker onto a read view', async () => {
  const Child = Spec.fragment({
    state: { n: Schema.natural() },
    rules: ({ n }) => [Spec.init(Expr.eq(n, 0))],
    expose: ({ n }) => ({ n: Spec.read(n) }),
  });
  const Model = Spec.define('Model', {
    state: { own: Schema.natural() },
    parts: () => ({ child: Child }),
    rules: ({ own }, _, { child }) => [
      Spec.init(Expr.eq(own, 0)),
      Spec.action('Change', { updates: [Spec.set(Object.assign({}, own, child.n), 42)] }),
    ],
  });
  await expect(Spec.build(Model())).rejects.toThrow(/writable/u);
});

it('preserves the receiver when forwarding operations on exposed views', async () => {
  const Store = Spec.fragment({
    state: { on: Schema.boolean() },
    rules: ({ on }) => [Spec.init(Expr.eq(on, false))],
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
