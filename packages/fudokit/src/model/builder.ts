import { canonical } from '../canonical.ts';
import { decode, InputError } from '../Schema.ts';
import type { Domain, FieldOutput, In, MissingKey, Out, Validator } from '../Schema.ts';
import { Assembly } from './assembly.ts';
import type { Fields, Handles, Scope, Snapshot } from './assembly.ts';
import type { Scalar } from './nodes.ts';
import type { Read, Rule, Views } from './rules.ts';
import { bindCallback, entriesOf, invalid, segment } from './validate.ts';

export { statePath } from './assembly.ts';

type Rules = ReadonlyArray<Rule>;
type Values<S extends Fields> = { readonly [K in keyof S]: FieldOutput<S[K], K> };
type CheckedViews<E> = { readonly [K in keyof E]: E[K] | MissingKey<K> };
type Actions<R extends Rules> = Extract<R[number], { kind: 'action' }>['name'];

const mount = Symbol('mount');
declare const partState: unique symbol;
declare const partActions: unique symbol;

export interface Part<E, S, A extends string> {
  readonly [mount]: (assembly: Assembly, scope: Scope) => E;
  readonly [partState]?: S;
  readonly [partActions]?: A;
}

type Empty = Record<never, never>;

// Retain optional keys in a conditional record without accepting a missing
// validator for a required field.
type StateFields<S extends Fields> = S & { [K in keyof S]: Domain };

interface FragmentOptions<S extends Fields, R extends Rules> {
  readonly state: StateFields<S>;
  readonly rules: (state: Handles<S>) => R;
}

/** Mount fresh private fields and rules for each use, sharing only the explicit interface. */
export function fragment<const S extends Fields, const R extends Rules, const E extends Views>(
  options: FragmentOptions<S, R> & { readonly expose: (state: Handles<S>) => E },
): Part<NoInfer<CheckedViews<E>>, Values<S>, Actions<R>>;
export function fragment<const S extends Fields, const R extends Rules, const E extends Views = Empty>(
  options: FragmentOptions<S, R> & { readonly expose?: (state: Handles<S>) => E },
): Part<NoInfer<Partial<E>>, Values<S>, Actions<R>>;
export function fragment(options: {
  readonly state: Fields;
  readonly rules: (state: Handles<Fields>) => Rules;
  readonly expose?: (state: Handles<Fields>) => Views;
}): Part<Views, object, string> {
  const { state, expose: exposeView } = options;
  const rules = bindCallback(options.rules, options, 'rules');
  const expose = exposeView && bindCallback(exposeView, options, 'expose');
  const fields = Object.freeze(Object.fromEntries(entriesOf(state, 'state')));
  return Object.freeze({
    [mount](assembly: Assembly, scope: Scope) {
      const refs = assembly.allocate(scope, fields);
      assembly.add(scope, rules(refs));
      return assembly.expose(scope, expose?.(refs) ?? {});
    },
  });
}

export function each<E, S, A extends string>(
  count: number,
  part: Part<E, S, A>,
): Part<ReadonlyArray<E>, ReadonlyArray<S>, A> {
  return Object.freeze({
    [mount](assembly: Assembly, scope: Scope) {
      // The result is a real JavaScript array, not an unbounded iterable.
      if (!Number.isSafeInteger(count) || count < 1 || count > 2 ** 32 - 1) {
        invalid(scope.join('.'), 'Expected a positive integer representable as an array length');
      }
      return Object.freeze(Array.from({ length: count }, (_, i) => part[mount](assembly, [...scope, i])));
    },
  });
}

// Under plain --strict an absent branch of a conditional mount can infer { key?: undefined }.
type Parts = Readonly<Record<string, Part<unknown, unknown, string> | undefined>>;
// Distribute over the present part of an optional mount, preserving the optional key itself.
type Exposure<T> = T extends Part<infer E, unknown, string> ? E : never;
type LocalState<T> = T extends Part<unknown, infer S, string> ? S : never;
type Exposed<P extends Parts> = { readonly [K in keyof P]: Exposure<P[K]> | MissingKey<K> };
type PrivateState<P extends Parts> = { readonly [K in keyof P]: LocalState<P[K]> };
type Qualified<K extends string, S, A extends string> =
  S extends ReadonlyArray<infer Item> ? Qualified<`${K}[${number}]`, Item, A> : `${K}.${A}`;
type MountedActions<K extends string, T> = T extends Part<unknown, infer S, infer A> ? Qualified<K, S, A> : never;
type PrivateActions<P extends Parts> = P extends unknown
  ? { [K in keyof P & (string | number)]: MountedActions<`${K}`, P[K]> }[keyof P & (string | number)]
  : never;

// A command must occur in every possible rule list. Only required tuple slots
// with a single literal action name can establish this, never an array element.
type IsUnion<T, All = T> = T extends unknown ? ([All] extends [T] ? false : true) : never;
type Fixed<K extends string> = Empty extends Record<K, 1> ? never : true extends IsUnion<K> ? never : K;
type RequiredActions<R extends Rules> = {
  [K in keyof R & `${number}`]: R[K] extends { kind: 'action'; name: infer N extends string } ? Fixed<N> : never;
}[keyof R & `${number}`];
type Missing<R extends Rules, K extends string> = R extends unknown ? Exclude<K, RequiredActions<R>> : never;
type Candidates<R extends Rules> = R extends unknown ? RequiredActions<R> : never;
type Commands<R extends Rules> = Exclude<Candidates<R>, Missing<R, Candidates<R>>>;

type Intersect<T> = (T extends unknown ? (value: T) => void : never) extends (value: infer Result) => void
  ? Result
  : never;
type Aliases<P extends Parts> = Intersect<
  {
    [K in keyof P & (string | number)]: {
      readonly [
        J in keyof Exposed<P>[K] & (string | number) as Exposed<P>[K][J] extends Read<Scalar>
          ? `${Fixed<`${K}`>}.${Fixed<`${J}`>}`
          : never
      ]: Exposed<P>[K][J] extends Read<infer A> ? A : never;
    };
  }[keyof P & (string | number)]
>;

// A computed key can also select an entry from the other half of the snapshot.
// An optional named key can be occupied by the other half only when absent.
// Required named entries are precise: assembly rejects duplicate identities.
type Entries<T> = T extends unknown ? T[keyof T] : never;
type At<T, K> = T extends unknown ? T[K & keyof T] : never;
type Indexed<T, Other> = {
  readonly [K in keyof T]:
    | T[K]
    | (Empty extends Record<K, 1> ? Entries<Other> | undefined : Empty extends Pick<T, K> ? At<Other, K> : never);
};
type SnapshotState<Root, Mounted> = Indexed<Root, Mounted> & Indexed<Mounted, Root>;

type Shape<S extends Fields, P extends Parts, R extends Rules> = {
  state: SnapshotState<Values<S>, PrivateState<P>>;
  actions: Actions<R> | PrivateActions<P>;
  commands: Commands<R>;
  observations: {
    readonly [K in keyof S & (string | number) as S[K] extends Validator ? Fixed<`${K}`> : never]: FieldOutput<S[K], K>;
  } & Aliases<P>;
};

export interface Meta {
  readonly state: unknown;
  readonly actions: string;
  readonly commands: string;
  readonly observations: unknown;
}

declare const meta: unique symbol;
const owner = Symbol('definition');
const assemble = Symbol('assemble');
const prepared = Symbol('prepared');

export interface Typed<M extends Meta = Meta> {
  readonly [meta]: M;
}

export interface Instance<N extends string = string, M extends Meta = Meta> extends Typed<M> {
  readonly name: N;
  readonly [owner]: object;
  readonly [assemble]: (signal?: AbortSignal) => Promise<Snapshot>;
}

export interface Built<N extends string = string, M extends Meta = Meta> extends Instance<N, M> {
  readonly [prepared]: Snapshot;
}

export interface Definition<
  N extends string,
  Args extends Array<unknown>,
  M extends Meta,
  I extends Validator | undefined,
> extends Typed<M> {
  readonly name: N;
  readonly inputSchema: I;
  (...args: Args): Instance<N, M>;
}

export type StateOf<D extends Typed> = D[typeof meta]['state'];
export type ActionOf<D extends Typed> = D[typeof meta]['actions'];

interface Body<S extends Fields, I, P extends Parts, R extends Rules> {
  readonly state: StateFields<S>;
  readonly parts?: (input: I) => P;
  readonly rules: (state: Handles<S>, input: I, parts: NoInfer<Exposed<P>>) => R;
}

// Standard Schema does not cancel a running validator. Stop waiting, remove
// the listener and leave the race attached to any late rejection.
async function decodeInput(schema: Validator, encoded: unknown, signal?: AbortSignal) {
  if (!signal) {
    return decode(schema, encoded);
  }
  const interrupted = Promise.withResolvers<never>();
  const abort = () => interrupted.reject(signal.reason);
  signal.addEventListener('abort', abort, { once: true });
  try {
    return await Promise.race([decode(schema, encoded), interrupted.promise]);
  } finally {
    signal.removeEventListener('abort', abort);
  }
}

function callbacks<I>(body: Body<Fields, I, Parts, Rules>) {
  const { parts, rules } = body;
  return {
    parts: parts && bindCallback(parts, body, 'parts'),
    rules: bindCallback(rules, body, 'rules'),
  };
}

// An expected return type cannot establish that a callback exists. Only a
// required parts callback can guarantee the mounts it returns.
type Mounted<S extends Fields, I, P extends Parts, R extends Rules> = Body<S, I, P, R> & {
  readonly parts: (input: I) => P;
};
/** Describe a specification. Decoding, mounting and rule collection are deferred until build. */
export function define<N extends string, const S extends Fields, const R extends Rules, const P extends Parts>(
  name: N,
  body: Mounted<S, undefined, P, R> & { readonly input?: never },
): Definition<N, [], NoInfer<Shape<S, P, R>>, undefined>;
export function define<N extends string, const S extends Fields, const R extends Rules, const P extends Parts = Empty>(
  name: N,
  body: Body<S, undefined, Partial<P>, R> & { readonly input?: never },
): Definition<N, [], NoInfer<Shape<S, Partial<P>, R>>, undefined>;
export function define<
  N extends string,
  I extends Validator,
  const S extends Fields,
  const R extends Rules,
  const P extends Parts,
>(
  name: N,
  body: Mounted<S, Out<I>, P, R> & { readonly input: I },
): Definition<N, [input: In<I>], NoInfer<Shape<S, P, R>>, I>;
export function define<
  N extends string,
  I extends Validator,
  const S extends Fields,
  const R extends Rules,
  const P extends Parts = Empty,
>(
  name: N,
  body: Body<S, Out<I>, Partial<P>, R> & { readonly input: I },
): Definition<N, [input: In<I>], NoInfer<Shape<S, Partial<P>, R>>, I>;
export function define(
  name: string,
  body:
    | (Body<Fields, undefined, Parts, Rules> & { readonly input?: never })
    | (Body<Fields, unknown, Parts, Rules> & { readonly input: Validator }),
): object {
  const { input, state } = body;
  const fields = Object.freeze(Object.fromEntries(entriesOf(state, 'state')));
  // Capture callbacks now, not when a caller may have reused the options object.
  const captured = input === undefined ? { fixed: callbacks(body) } : { input, parameterized: callbacks(body) };
  function collect<I>(source: ReturnType<typeof callbacks<I>>, decoded: I, encoded: string | InputError) {
    const assembly = new Assembly();
    const refs = assembly.allocate([], fields);
    const views = entriesOf(source.parts?.(decoded) ?? {}, 'parts').map(([key, part]) => {
      segment(key, 'parts.' + key);
      if (!part || typeof part[mount] !== 'function') {
        invalid('parts.' + key, 'Expected a fragment; omit the key for an absent mount');
      }
      if (assembly.states.has(key)) {
        invalid('parts.' + key, 'Duplicate scope: a part cannot share a name with a state variable');
      }
      return [key, part[mount](assembly, [key])] as const;
    });
    const mounted = Object.fromEntries(views);
    Object.setPrototypeOf(mounted, null);
    assembly.add([], source.rules(refs, decoded, Object.freeze(mounted)));
    return assembly.finish(name, encoded);
  }
  const describe = (...args: Array<unknown>) =>
    Object.freeze({
      name,
      [owner]: describe,
      async [assemble](signal?: AbortSignal) {
        if (args.length !== (input === undefined ? 0 : 1)) {
          invalid('input', input === undefined ? 'This specification takes no arguments' : 'Expected one argument');
        }
        if (captured.fixed) {
          return collect(captured.fixed, undefined, '[]');
        }
        // A validator can mutate its argument or return an opaque value. Snapshot first,
        // but only require portability if a caller later requests a replay identity.
        let encoded: string | InputError;
        try {
          encoded = canonical(args);
        } catch (error) {
          if (!(error instanceof InputError)) {
            throw error;
          }
          encoded = error;
        }
        const decoded = await decodeInput(captured.input, args[0], signal);
        signal?.throwIfAborted();
        return collect(captured.parameterized, decoded.value, encoded);
      },
    });
  Object.defineProperty(describe, 'name', { value: name });
  return Object.freeze(Object.assign(describe, { inputSchema: input }));
}

function isBuilt(instance: Instance): instance is Built {
  return prepared in instance;
}

/** Build afresh unless explicitly given a reusable, immutable snapshot. */
export function build<I extends Instance>(
  instance: I,
  options?: { readonly signal?: AbortSignal | undefined },
): Promise<Built<I['name'], I[typeof meta]>>;
export async function build(
  instance: Instance,
  options: { readonly signal?: AbortSignal | undefined } = {},
): Promise<Built> {
  const { signal } = options;
  signal?.throwIfAborted();
  if (typeof instance?.[assemble] !== 'function') {
    invalid('instance', 'Expected a concrete specification instance');
  }
  if (isBuilt(instance)) {
    return instance;
  }
  const snapshot = await instance[assemble](signal);
  signal?.throwIfAborted();
  return Object.freeze({ ...instance, [prepared]: snapshot, [assemble]: () => Promise.resolve(snapshot) });
}

export function inputOf(built: Built) {
  const input = built[prepared].input;
  if (input instanceof InputError) {
    throw input;
  }
  return input;
}

export function modelOf(built: Built) {
  return built[prepared].model;
}

export function belongsTo(instance: Instance, definition: Typed) {
  return instance?.[owner] === definition;
}

export function hasRootAction(built: Built, name: string) {
  return built[prepared].hasRootAction(name);
}

export function selectableField(built: Built, name: string) {
  return built[prepared].selectableField(name);
}
