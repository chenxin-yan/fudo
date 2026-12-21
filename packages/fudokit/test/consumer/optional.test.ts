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

it.each([true, false])('preserves mutually exclusive views and mounts (enabled: %s)', async enabled => {
  const Switch = Spec.fragment({
    state: { on: Schema.boolean() },
    rules: ({ on }) => [Spec.init(Expr.eq(on, false))],
    expose: ({ on }) => (enabled ? { enable: () => Spec.set(on, true) } : { disable: () => Spec.set(on, false) }),
  });
  const left = { left: Switch };
  const right = { right: Switch };
  const Model = Spec.define('Alternatives', {
    state: {},
    parts: () => (enabled ? left : right),
    rules: (_, __, parts) => {
      const view = 'left' in parts ? parts.left : parts.right;
      const update = view.enable ? view.enable() : view.disable();
      return [Spec.action('Flip', { updates: [update] })];
    },
  });
  type Snapshot = Spec.StateOf<typeof Model>;
  expectTypeOf<Snapshot>().toExtend<{ left: { on: boolean } } | { right: { on: boolean } }>();
  await Spec.build(Model());
});

it('checks computed input and state keys without inheriting undeclared fields', async () => {
  const name: string = 'flag';
  const Model = Spec.define('Dynamic', {
    input: Schema.struct({ [name]: Schema.boolean(), fixed: Schema.boolean() }),
    state: { [name]: Schema.boolean() },
    rules: (state, input) => {
      expectTypeOf<(typeof input)['missing']>().toEqualTypeOf<boolean | undefined>();
      expectTypeOf(input.fixed).toBeBoolean();
      const key: string = 'toString';
      expect(input[key]).toBeUndefined();
      expect(state[key]).toBeUndefined();
      const flag = state[name];
      if (!flag) {
        throw new Error('Missing flag');
      }
      return [Spec.init(Expr.eq(flag, input.fixed))];
    },
  });
  await Spec.build(Model({ flag: true, fixed: false }));
});

it('checks the selected replica before calling an operation', async () => {
  const Model = Spec.define('Replicas', {
    input: Schema.natural(),
    state: {},
    parts: () => ({ nodes: Spec.each(1, Store) }),
    rules: (_, selected, { nodes }) => {
      const node = nodes.at(selected);
      expectTypeOf<undefined>().toExtend<typeof node>();
      if (!node) {
        throw new RangeError('Unknown replica');
      }
      return [Spec.action('Reset', { updates: [node.reset()] })];
    },
  });
  await Spec.build(Model(0));
  await expect(Spec.build(Model(1))).rejects.toThrow('Unknown replica');
});

it.each([false, true])('retains common input and state fields (debug: %s)', async flag => {
  const limit = Schema.natural();
  const debug = Schema.boolean();
  const fields = flag ? { limit, debug } : { limit };
  const Model = Spec.define('Limits', {
    input: Schema.struct(fields),
    state: fields,
    rules: (state, input) => {
      expectTypeOf(input.limit).toBeNumber();
      expectTypeOf(input.debug).toEqualTypeOf<boolean | undefined>();
      return [
        Spec.init(Expr.eq(state.limit, input.limit)),
        ...(state.debug ? [Spec.init(Expr.eq(state.debug, input.debug ?? false))] : []),
      ];
    },
  });
  expectTypeOf<{ limit: string; debug: true }>().not.toExtend<Parameters<typeof Model>[0]>();
  expectTypeOf<Spec.StateOf<typeof Model>['limit']>().toBeNumber();
  await Spec.build(Model(flag ? { limit: 10, debug: true } : { limit: 10 }));
});

// Declaration emit must not depend on private helpers for generic field types.
export function wrap<V extends Schema.Validator>(value: V) {
  return Schema.struct({ value });
}

export function record<F extends Record<string, Schema.Validator>>(fields: F) {
  return Schema.struct(fields);
}

it('keeps generic struct validators portable and rejects undefined required fields', () => {
  const limit = Schema.natural();
  const single = wrap(limit);
  const pair = record({ limit, debug: Schema.boolean() });
  expectTypeOf<Schema.Output<typeof single>['value']>().toBeNumber();
  expectTypeOf<Schema.Output<typeof pair>['debug']>().toBeBoolean();
  const invalid = (enabled: boolean, debug: Schema.Domain<boolean> | undefined) => {
    const fields = enabled ? { limit, debug } : { limit };
    // @ts-expect-error a required field cannot be undefined
    Schema.struct({ debug });
    // @ts-expect-error omission in one branch cannot hide a missing validator in the other
    Schema.struct(fields);
    // @ts-expect-error a field must have a domain whenever present
    Spec.define('Missing', { state: fields, rules: () => [] });
    // @ts-expect-error private fields require domains too
    Spec.fragment({ state: { debug }, rules: () => [] });
  };
  expect(() => invalid(true, undefined)).toThrow('Expected a validator for debug');
});

it('preserves repeated scopes when the later parts callback has an explicit parameter type', async () => {
  const Model = Spec.define('Annotated', {
    input: Schema.natural(),
    state: {},
    rules: (_, __, { nodes }) => {
      const first = nodes.at(0);
      if (!first) {
        throw new Error('Missing store');
      }
      return [Spec.action('Reset', { updates: [first.reset()] })];
    },
    parts: (count: number) => ({ nodes: Spec.each(count, Store) }),
  });
  expectTypeOf<Spec.ActionOf<typeof Model>>().toEqualTypeOf<'Reset' | `nodes[${number}].Save`>();
  expectTypeOf<Spec.StateOf<typeof Model>['nodes']>().toEqualTypeOf<ReadonlyArray<{ readonly saved: boolean }>>();
  await Spec.build(Model(1));
});

// Exercise declaration emit for a domain record with no explicit scalar parameter.
export function dynamic(fields: Record<string, Schema.Domain>) {
  return Spec.define('Dynamic', {
    state: fields,
    rules: ({ flag }) => (flag ? [Spec.init(Expr.eq(flag, false))] : []),
  });
}

it('names the default scalar type through a public export', async () => {
  const Dynamic = dynamic({ flag: Schema.boolean() });
  expectTypeOf<Spec.StateOf<typeof Dynamic>[string]>().toEqualTypeOf<Schema.Scalar | undefined>();
  await Spec.build(Dynamic());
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
