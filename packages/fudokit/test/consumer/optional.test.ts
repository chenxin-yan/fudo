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
    rules: ({ ready }) => [Spec.init(Expr.eq(ready, true))],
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
  await Spec.build(Field());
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
