import { decode, InputError, readField } from '../Schema.ts';
import type { Out, Validator } from '../Schema.ts';
import { belongsTo, build, hasRootAction, selectableField } from './builder.ts';
import type { Definition, Instance, Meta } from './builder.ts';
import { accepts } from './domain.ts';
import type { Scalar, StateNode } from './nodes.ts';
import { invalid } from './validate.ts';

/** A bare action name rejects payloads. An object requires a payload schema. */
export type Binding<Name extends string = string> = Name | { readonly name: Name; readonly payload: Validator };

type Decoded<B extends Binding> = B extends {
  readonly name: infer Name;
  readonly payload: infer Payload extends Validator;
}
  ? { readonly name: Name; readonly payload: Out<Payload> }
  : { readonly name: B; readonly payload?: never };

type IsUnion<T, All = T> = T extends unknown ? ([All] extends [T] ? false : true) : never;
type Varies<K extends string> = Record<never, never> extends Record<K, true> ? true : IsUnion<K>;

// An empty selection must not collapse a union to {}. For nonempty
// selections only shadow Object's built-in names that would appear present.
type FixedObservation<Fields, Selected extends keyof Fields> = Readonly<
  Pick<Fields, Selected> & {
    [
      K in Exclude<keyof Fields, Selected> & ([Selected] extends [never] ? string : keyof typeof Object.prototype)
    ]?: never;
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

async function decodeCommand(commands: ReadonlyMap<string, Validator | undefined>, data: unknown) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return issue([], 'Expected a command');
  }
  const name = readField(data, 'name')?.value;
  if (typeof name !== 'string') {
    return issue(['name'], 'Expected a command name');
  }
  if (!commands.has(name)) {
    return issue(['name'], 'Unknown command');
  }
  const payload = commands.get(name);
  const extra = Reflect.ownKeys(data).find(key => key !== 'name' && (key !== 'payload' || payload === undefined));
  if (extra !== undefined) {
    return issue([extra], 'Unexpected field');
  }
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
  const observation = Object.fromEntries(entries);
  Object.setPrototypeOf(observation, null);
  return Object.freeze(observation);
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
  const commands = new Map<string, Validator | undefined>();
  for (const selection of options.commands) {
    const name = typeof selection === 'string' ? selection : selection?.name;
    if (typeof name !== 'string') {
      invalid('commands', 'Expected an action name or a command with a payload schema');
    }
    if (commands.has(name)) {
      invalid('commands.' + name, 'Duplicate command');
    }
    if (typeof selection === 'string') {
      commands.set(name, undefined);
    } else {
      const { payload } = selection;
      if (typeof payload?.['~standard']?.validate !== 'function') {
        invalid(`commands.${name}.payload`, 'Expected a payload schema; use a string for a command without a payload');
      }
      commands.set(name, payload);
    }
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
