import { decode, InputError } from '../Schema.ts';
import type { Out, Validator } from '../Schema.ts';
import { belongsTo, build, hasRootAction, selectableField } from './builder.ts';
import type { Definition, Instance, Meta } from './builder.ts';
import { accepts } from './domain.ts';
import type { Scalar, StateNode } from './nodes.ts';
import { invalid } from './validate.ts';

export interface Binding<Name extends string = string, Payload extends Validator | undefined = Validator | undefined> {
  readonly name: Name;
  // Keeping this key in both variants prevents conditional bindings from erasing the payload.
  readonly payload: Payload;
}

export function command<Name extends string>(name: Name): Binding<Name, undefined>;
export function command<Name extends string, Payload extends Validator>(
  name: Name,
  payload: Payload,
): Binding<Name, Payload>;
export function command(name: string, payload?: Validator) {
  return Object.freeze({ name, payload });
}

type Decoded<B> =
  B extends Binding<infer Name, infer Payload>
    ? Payload extends Validator
      ? { readonly name: Name; readonly payload: Out<Payload> }
      : { readonly name: Name; readonly payload?: never }
    : never;
type IsUnion<T, All = T> = T extends unknown ? ([All] extends [T] ? false : true) : never;
type Varies<K extends string> = Record<never, never> extends Record<K, true> ? true : IsUnion<K>;

// Describe inherited values explicitly. Otherwise TypeScript can collapse
// a choice of projections to just Object's constructor or just the scalar.
type Prototype = typeof Object.prototype;
type LegacyKey = '__proto__' | '__defineGetter__' | '__defineSetter__' | '__lookupGetter__' | '__lookupSetter__';
// Only an empty selection needs negative properties for ordinary keys.
// Otherwise it would behave like {} and absorb a more specific object type.
type AbsentKeys<Fields, Selected> = Exclude<keyof Fields, Selected | keyof Prototype> &
  ([Selected] extends [never] ? string : LegacyKey);
type FixedObservation<Fields, Selected extends keyof Fields> = Readonly<
  Pick<Fields, Selected> &
    Pick<Prototype, Exclude<keyof Fields & keyof Prototype, Selected>> & {
      [K in AbsentKeys<Fields, Selected>]?: K extends LegacyKey ? unknown : never;
    }
>;

// A variable list or even one computed key cannot guarantee a fixed object shape.
type Observed<Fields, Keys extends ReadonlyArray<keyof Fields & string>> =
  true extends IsUnion<Keys>
    ? unknown
    : number extends Keys['length']
      ? unknown
      : true extends { [I in keyof Keys]: Varies<Keys[I]> }[number]
        ? unknown
        : FixedObservation<Fields, Keys[number]>;

interface Decoders<C, O> {
  readonly decodeCommand: (data: unknown) => Promise<C>;
  readonly decodeObservation: (data: unknown) => Promise<O>;
}

export interface Projection<N extends string, M extends Meta, C, O> {
  readonly bind: (instance: Instance<N, M>) => Promise<Decoders<C, O>>;
}

type Projected = { bind: (instance: never) => Promise<Decoders<unknown, unknown>> };
type Bound<P extends Projected> = Awaited<ReturnType<P['bind']>>;
export type Command<P extends Projected> = Awaited<ReturnType<Bound<P>['decodeCommand']>>;
export type Observation<P extends Projected> = Awaited<ReturnType<Bound<P>['decodeObservation']>>;

function issue(path: Array<PropertyKey>, message: string): never {
  throw new InputError([{ path, message }]);
}

// Distinguish an absent field from an explicitly supplied undefined value.
function readField(data: unknown, key: string): { value: unknown } | undefined {
  try {
    const field = Object.getOwnPropertyDescriptor(data, key);
    return field && { value: field.get ? field.get.call(data) : field.value };
  } catch (error) {
    throw new InputError([{ path: [key], message: 'Cannot read field' }], { cause: error });
  }
}

async function decodeCommand(commands: ReadonlyMap<string, Binding>, data: unknown) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return issue([], 'Expected a command');
  }
  const requested = readField(data, 'name')?.value;
  if (typeof requested !== 'string') {
    return issue(['name'], 'Expected a command name');
  }
  const selected = commands.get(requested);
  if (!selected) {
    return issue(['name'], 'Unknown command');
  }
  const extra = Reflect.ownKeys(data).find(
    key => key !== 'name' && (key !== 'payload' || selected.payload === undefined),
  );
  if (extra !== undefined) {
    return issue([extra], 'Unexpected field');
  }
  const { name, payload } = selected;
  if (payload === undefined) {
    return { name };
  }
  const input = readField(data, 'payload');
  if (!input) {
    return issue(['payload'], 'Missing field');
  }
  try {
    const decoded = await decode(payload, input.value);
    return { name, payload: decoded.value };
  } catch (error) {
    if (!(error instanceof InputError)) {
      throw error;
    }
    throw new InputError(
      error.issues.map(i => ({ message: i.message, path: ['payload', ...(i.path ?? [])] })),
      { cause: error },
    );
  }
}

function decodeObservation(fields: ReadonlyMap<string, StateNode>, data: unknown) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return issue([], 'Expected an observation');
  }
  const entries: Array<[string, Scalar]> = [];
  for (const [key, field] of fields) {
    const input = readField(data, key);
    if (!input) {
      return issue([key], 'Missing observation');
    }
    const { value } = input;
    if (
      (typeof value !== 'number' && typeof value !== 'string' && typeof value !== 'boolean') ||
      !accepts(field.domain, value)
    ) {
      return issue([key], 'Value outside the observed domain');
    }
    entries.push([key, value]);
  }
  const extra = Reflect.ownKeys(data).find(key => typeof key !== 'string' || !fields.has(key));
  if (extra !== undefined) {
    return issue([extra], 'Unexpected observation');
  }
  return Object.freeze(Object.fromEntries(entries));
}

/** Select a test boundary without changing the model or granting access to private state. */
export function project<
  N extends string,
  M extends Meta,
  Args extends Array<unknown>,
  I extends Validator | undefined,
  const C extends ReadonlyArray<Binding<NoInfer<M>['commands']>>,
  const O extends ReadonlyArray<keyof NoInfer<M>['observations'] & string>,
>(
  definition: Definition<N, Args, M, I>,
  options: { readonly commands: C; readonly observations: O },
): Projection<N, M, Decoded<C[number]>, Observed<M['observations'], O>>;
export function project<N extends string, M extends Meta, Args extends Array<unknown>, I extends Validator | undefined>(
  definition: Definition<N, Args, M, I>,
  options: { readonly commands: ReadonlyArray<Binding>; readonly observations: ReadonlyArray<string> },
): Projection<N, M, unknown, unknown> {
  const commands = new Map<string, Binding>();
  for (const { name, payload } of options.commands) {
    if (commands.has(name)) {
      invalid('commands.' + name, 'Duplicate command');
    }
    commands.set(name, { name, payload });
  }
  const keys = new Set(options.observations);
  if (keys.size !== options.observations.length) {
    invalid('observations', 'Duplicate observation');
  }

  return {
    async bind(instance) {
      if (!belongsTo(instance, definition)) {
        invalid('projection', 'Instance belongs to a different specification');
      }
      const built = await build(instance);
      for (const name of commands.keys()) {
        if (!hasRootAction(built, name)) {
          invalid('commands.' + name, 'Action is not available at the model boundary');
        }
      }
      const fields = new Map<string, StateNode>();
      const seen = new Set<StateNode>();
      for (const key of keys) {
        const field = selectableField(built, key);
        if (!field) {
          return invalid('observations.' + key, 'State is not exposed by this instance');
        }
        if (seen.has(field)) {
          invalid('observations.' + key, 'The same state variable was selected twice');
        }
        seen.add(field);
        fields.set(key, field);
      }
      return {
        decodeCommand: data => decodeCommand(commands, data),
        decodeObservation: async data => decodeObservation(fields, data),
      };
    },
  };
}
