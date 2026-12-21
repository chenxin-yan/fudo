import { Expr, Schema, Spec } from 'fudokit';
import { expect, expectTypeOf, it } from 'vite-plus/test';

const Store = Spec.fragment({
  state: { saved: Schema.boolean() },
  rules: ({ saved }) => [Spec.init(Expr.eq(saved, false)), Spec.action('Save', { updates: [Spec.set(saved, true)] })],
  expose: ({ saved }) => ({ reset: () => Spec.set(saved, false) }),
});

it('retains possible private fields and actions without requiring a conditional mount', async () => {
  const Job = Spec.define('Job', {
    input: Schema.boolean(),
    state: { ready: Schema.boolean() },
    parts: enabled => ({ ...(enabled && { store: Store }) }),
    rules: ({ ready }, _, { store }) => {
      expectTypeOf(store).not.toBeAny();
      expectTypeOf<undefined>().toExtend<typeof store>();
      if (store) {
        expectTypeOf(store.reset).returns.toEqualTypeOf<Spec.Update>();
        expectTypeOf(store).not.toHaveProperty('typo');
      }
      return [
        Spec.init(Expr.eq(ready, true)),
        Spec.action('Stay', { updates: [Spec.set(ready, ready), ...(store ? [store.reset()] : [])] }),
      ];
    },
  });
  type State = Spec.StateOf<typeof Job>;
  type Path = Spec.Trace<typeof Job>;
  expectTypeOf<Path[0]['state']['store']>().toEqualTypeOf<{ readonly saved: boolean } | undefined>();
  expectTypeOf<Path[1]['action']>().toEqualTypeOf<'Stay' | 'store.Save'>();
  expectTypeOf<State['store']>().toEqualTypeOf<{ readonly saved: boolean } | undefined>();
  expectTypeOf<Spec.ActionOf<typeof Job>>().toEqualTypeOf<'Stay' | 'store.Save'>();
  await Spec.build(Job(true));
  await Spec.build(Job(false));
});

it('includes both root and private values when indexing a mixed snapshot', async () => {
  const Mounted = Spec.define('Mounted', {
    input: Schema.literals('store', 'cache'),
    state: { ready: Schema.boolean() },
    parts: name => ({ [name]: Store }),
    rules: ({ ready }, name, parts) => {
      // Check the declared type, independent of noUncheckedIndexedAccess.
      expectTypeOf<undefined>().toExtend<(typeof parts)['store']>();
      const selected = parts[name];
      if (!selected) {
        throw new Error('Missing store');
      }
      return [Spec.init(Expr.eq(ready, true)), Spec.action('Reset', { updates: [selected.reset()] })];
    },
  });
  const Field = Spec.define('Field', {
    state: { [String('ready')]: Schema.boolean() },
    parts: () => ({ store: Store }),
    rules: ({ ready }) => (ready ? [Spec.init(Expr.eq(ready, true))] : []),
  });
  type Mixed = boolean | { readonly saved: boolean } | undefined;
  type A = Spec.StateOf<typeof Mounted>;
  type B = Spec.StateOf<typeof Field>;
  expectTypeOf<A[string]>().toEqualTypeOf<Mixed>();
  expectTypeOf<B[string]>().toEqualTypeOf<Mixed>();
  expectTypeOf<A['ready']>().toEqualTypeOf<boolean>();
  expectTypeOf<B['store']>().toEqualTypeOf<{ readonly saved: boolean }>();
  await Spec.build(Mounted('store'));
  await Spec.build(Mounted('cache'));
  await Spec.build(Field());
});

it.each(['store', 'ready'])('allows the root field %s to occupy an absent mount', async name => {
  const Model = Spec.define('SharedName', {
    state: { [name]: Schema.boolean() },
    parts: () => (name === 'store' ? {} : { store: Store }),
    rules: state => {
      expectTypeOf<undefined>().toExtend<(typeof state)['store']>();
      const field = state[name];
      if (!field) {
        throw new Error('Missing field');
      }
      return [Spec.init(Expr.eq(field, true))];
    },
  });
  type Snapshot = Spec.StateOf<typeof Model>;
  expectTypeOf<{ store: true }>().toExtend<Snapshot>();
  expectTypeOf<{ ready: true; store: { saved: false } }>().toExtend<Snapshot>();
  expectTypeOf<Snapshot['store']>().toEqualTypeOf<boolean | { readonly saved: boolean } | undefined>();
  await Spec.build(Model());
});

it('requires a presence check for a computed read alias', async () => {
  const alias: string = 'current';
  const Part = Spec.fragment({
    state: { saved: Schema.boolean() },
    rules: ({ saved }) => [Spec.init(Expr.eq(saved, true))],
    expose: ({ saved }) => ({ [alias]: Spec.read(saved) }),
  });
  const Model = Spec.define('ComputedRead', {
    state: {},
    parts: () => ({ store: Part }),
    rules: (_, __, { store }) => {
      expectTypeOf<(typeof store)['missing']>().toEqualTypeOf<Spec.Read<boolean> | undefined>();
      expect(store.missing).toBeUndefined();
      const current = store[alias];
      return current ? [Spec.invariant('Saved', current)] : [];
    },
  });
  await Spec.build(Model());
});

it('requires narrowing for branch-selected and numeric mounts', async () => {
  const Model = Spec.define('Model', {
    input: Schema.boolean(),
    state: { on: Schema.boolean() },
    parts: enabled => (enabled ? { store: Store, 2: Store } : { 2: Store }),
    rules: ({ on }, _, parts) => {
      expectTypeOf(parts.store).not.toBeAny();
      expectTypeOf<undefined>().toExtend<typeof parts.store>();
      expectTypeOf(parts[2].reset).returns.toEqualTypeOf<Spec.Update>();
      return [Spec.init(Expr.eq(on, false)), Spec.action('Stay', { updates: [parts[2].reset()] })];
    },
  });
  expectTypeOf<Spec.ActionOf<typeof Model>>().toEqualTypeOf<'Stay' | '2.Save' | 'store.Save'>();
  await Spec.build(Model(false));
});

it('does not unwrap a promise inside a Standard Schema success value', async () => {
  const pending = Promise.resolve(3);
  const input: Schema.Validator<string, Promise<number>> = {
    '~standard': { version: 1, vendor: 'probe', validate: () => ({ value: pending }) },
  };
  const Model = Spec.define('Model', {
    input,
    state: { on: Schema.boolean() },
    rules: ({ on }, v) => {
      expectTypeOf(v).toEqualTypeOf<Promise<number>>();
      expect(v).toBe(pending);
      return [Spec.init(Expr.eq(on, false))];
    },
  });
  await Spec.build(Model('3'));
});
