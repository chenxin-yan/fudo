import { decode, InputError, readField } from '../Schema.ts';
import type { In, Out, Validator } from '../Schema.ts';
import { belongsTo, build, hasRootAction, modelOf, selectableField } from './builder.ts';
import type { Built, Definition, Instance, Meta } from './builder.ts';
import { accepts } from './domain.ts';
import { declarations, isObject } from './nodes.ts';
import type { Scalar, StateNode } from './nodes.ts';
import { entriesOf, invalid } from './validate.ts';

/** A bare action name rejects payloads. An object requires a payload schema. */
export type Binding<Name extends string = string> = Name | { readonly name: Name; readonly payload: Validator };

type Request<B extends Binding, Wire extends boolean = false> = B extends {
  readonly name: infer Name;
  readonly payload: infer Payload extends Validator;
}
  ? { readonly name: Name; readonly payload: Wire extends true ? In<Payload> : Out<Payload> }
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

export interface Decoders<C, O> {
  readonly decodeCommand: (data: unknown) => Promise<C>;
  readonly decodeObservation: (data: unknown) => Promise<O>;
}

type ProjectionArgs<I, Fixed extends boolean> = [instance: I] | (Fixed extends true ? [] : never);

export interface Projection<N extends string, M extends Meta, C, O, Fixed extends boolean = false> {
  (...args: ProjectionArgs<Instance<N, M>, Fixed>): Promise<Decoders<C, O>>;
}

type Completion<A extends string> = ReadonlyArray<A> | 'atomic';

interface Roles<A extends string = string> {
  readonly outcomes: Readonly<Record<string, Completion<A>>>;
  readonly hidden: ReadonlyArray<A>;
  readonly excluded: ReadonlyArray<A>;
  /** Read the completion's post-state, or permit hidden actions before the read. */
  readonly observeAt: 'outcome' | 'after';
}

type Message = { readonly name: string; readonly payload?: unknown };

export interface Boundary<C extends Message = Message, O = unknown, R extends Roles['outcomes'] = Roles['outcomes']>
  extends Decoders<C, O>, Roles {
  readonly outcomes: R;
  readonly fields: ReadonlyMap<string, StateNode>;
  readonly payloads: ReadonlyArray<string>;
}

declare const encoded: unique symbol;

export interface Conformance<
  I = never,
  C extends Message = Message,
  O = unknown,
  E extends Message = Message,
  R extends Roles['outcomes'] = Roles['outcomes'],
  Fixed extends boolean = false,
> {
  readonly [encoded]?: E;
  (...args: ProjectionArgs<I, Fixed>): Promise<Boundary<C, O, R>>;
}

/** The original request on the wire, before the command's payload validator runs. */
export type Encoded<P extends Conformance> = NonNullable<P[typeof encoded]>;
export type Outcomes<P extends Conformance> = Bound<P>['outcomes'];

type Projected = (instance: never) => Promise<Decoders<unknown, unknown>>;
type Bound<P extends Projected> = Awaited<ReturnType<P>>;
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

type Selection<C, O> = { readonly commands: C; readonly observations: O };
type Legacy = { [K in keyof Roles]?: never };
type Root<M extends Meta> = Exclude<M['actions'], `${string}.${string}`>;
type Named<T> = T extends ReadonlyArray<infer A> ? A : never;
type Captured<T> = T extends ReadonlyArray<string> ? Readonly<T> : T;
// A computed index signature does not guarantee any particular command exists.
type Known<T> = { readonly [K in keyof T as Record<never, never> extends Record<K, 1> ? never : K]: Captured<T[K]> };
// Coverage considers every possible table. A conflict is certain only if the key
// is required in all alternatives. Binding checks the actual selection.
type PossibleRoles<C, T> = T extends unknown ? (C & keyof T) | Named<T[keyof T]> : never;
type RequiredKeys<T, K extends keyof T = keyof T> = K extends unknown
  ? [T] extends [Record<K, Completion<string>>]
    ? K
    : never
  : never;
type Classified<C, R extends Roles> = PossibleRoles<C, R['outcomes']> | R['hidden'][number] | R['excluded'][number];

// A tuple slot selects one request, not every member of its possible name union.
// Exclude only names that are guaranteed to be commands in this selection.
type FixedRequests<C extends ReadonlyArray<Binding>> = {
  [K in keyof C & `${number}`]: true extends Varies<Request<C[K]>['name']> ? never : Request<C[K]>['name'];
}[keyof C & `${number}`];

type CheckRoles<
  M extends Meta,
  C extends ReadonlyArray<Binding>,
  R extends Roles,
  Possible extends string = Request<C[number]>['name'],
  Fixed extends string = FixedRequests<C>,
  Reply = Completion<Exclude<Root<M>, Fixed | RequiredKeys<Known<R['outcomes']>>>>,
> = {
  readonly outcomes: Record<Exclude<keyof Known<R['outcomes']>, Possible>, never> &
    Readonly<Record<string, Reply>> &
    (string extends keyof R['outcomes'] ? unknown : Record<Fixed, Reply>);
} & (Exclude<M['commands'], Classified<Possible, R>> extends never
  ? unknown
  : { readonly missingActions: Exclude<M['commands'], Classified<Possible, R>> });

function names(values: unknown, path: string) {
  if (!Array.isArray(values)) {
    invalid(path, 'Expected a list of action names');
  }
  const result: Array<string> = [];
  for (const name of values) {
    if (typeof name !== 'string') {
      invalid(path, 'Expected an action name');
    }
    result.push(name);
  }
  return Object.freeze(result);
}

function capture(options: Partial<Roles>): Roles | undefined {
  if (!('outcomes' in options || 'hidden' in options || 'excluded' in options || 'observeAt' in options)) {
    return undefined;
  }
  const { outcomes, hidden, excluded, observeAt } = options;
  if (observeAt !== 'outcome' && observeAt !== 'after') {
    invalid('observeAt', 'Expected "outcome" or "after"');
  }
  if (!isObject(outcomes)) {
    invalid('outcomes', 'Declare the outcomes of each command');
  }
  const entries = entriesOf(outcomes, 'outcomes').map(([command, value]) => {
    const list = value === 'atomic' ? value : names(value, 'outcomes.' + command);
    if (list.length === 0) {
      invalid('outcomes.' + command, 'Declare at least one outcome or use "atomic"');
    }
    return [command, list] as const;
  });
  const table = Object.fromEntries(entries);
  Object.setPrototypeOf(table, null);
  return {
    outcomes: Object.freeze(table),
    hidden: names(hidden, 'hidden'),
    excluded: names(excluded, 'excluded'),
    observeAt,
  };
}

function classify(built: Built, commands: ReadonlyMap<string, Validator | undefined>, roles: Roles) {
  const { actions } = modelOf(built)[declarations];
  const assigned = new Map<string, string | undefined>(actions.map(({ name }) => [name, undefined]));
  const claim = (name: string, role: string) => {
    if (!assigned.has(name)) {
      invalid(role + '.' + name, 'Unknown action');
    }
    const previous = assigned.get(name);
    if (previous) {
      invalid(role + '.' + name, 'Duplicate classification; already assigned to ' + previous);
    }
    assigned.set(name, role);
  };
  for (const command of commands.keys()) {
    claim(command, 'commands');
    if (!Object.hasOwn(roles.outcomes, command)) {
      invalid('outcomes.' + command, 'Missing command outcomes');
    }
  }
  for (const [command, outcomes] of Object.entries(roles.outcomes)) {
    if (!commands.has(command)) {
      invalid('outcomes.' + command, 'Unknown command');
    }
    if (outcomes !== 'atomic') {
      for (const name of outcomes) {
        if (!hasRootAction(built, name)) {
          invalid('outcomes.' + command, 'Not a root action: ' + name);
        }
        claim(name, 'outcomes.' + command);
      }
    }
  }
  for (const role of ['hidden', 'excluded'] as const) {
    for (const name of roles[role]) {
      claim(name, role);
    }
  }
  for (const [name, role] of assigned) {
    if (!role) {
      invalid('projection.' + name, 'Unclassified action');
    }
  }
}

/** Select a test boundary without changing the model or granting access to private state. */
export function project<
  N extends string,
  M extends Meta,
  Args extends Array<unknown>,
  I extends Validator | undefined,
  const C extends ReadonlyArray<Binding<Root<NoInfer<M>>>>,
  const O extends ReadonlyArray<keyof NoInfer<M>['observations'] & string>,
  const R extends Roles<NoInfer<M>['actions']>,
>(
  definition: Definition<N, Args, M, I>,
  options: Selection<C, O> & R & CheckRoles<NoInfer<M>, NoInfer<C>, R>,
): Conformance<
  Instance<N, M>,
  Request<C[number]>,
  Observed<M['observations'], O>,
  Request<C[number], true>,
  Known<R['outcomes']>,
  [Args] extends [[]] ? true : false
>;
export function project<
  N extends string,
  M extends Meta,
  Args extends Array<unknown>,
  I extends Validator | undefined,
  const C extends ReadonlyArray<Binding<NoInfer<M>['commands']>>,
  const O extends ReadonlyArray<keyof NoInfer<M>['observations'] & string>,
>(
  definition: Definition<N, Args, M, I>,
  options: Selection<C, O> & Legacy,
): Projection<N, M, Request<C[number]>, Observed<M['observations'], O>, [Args] extends [[]] ? true : false>;
export function project<N extends string, M extends Meta, I extends Validator | undefined>(
  definition: Definition<N, Array<unknown>, M, I>,
  options: Selection<ReadonlyArray<Binding>, ReadonlyArray<string>> & Partial<Roles>,
): Projection<N, M, unknown, unknown> {
  const roles = capture(options);
  if (roles && (!Array.isArray(options.commands) || !Array.isArray(options.observations))) {
    invalid('projection', 'Expected lists of commands and observations');
  }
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
      if (roles && Reflect.ownKeys(selection).some(key => key !== 'name' && key !== 'payload')) {
        invalid('commands.' + name, 'Only name and payload are supported; a payload cannot parameterize an action');
      }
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

  return async (...args: [] | [Instance<N, M>]) => {
    if (args.length > 1) {
      invalid('projection', 'Expected a single specification instance');
    }
    const instance = args.length === 0 && definition.inputSchema === undefined ? definition() : args[0];
    if (!instance || !belongsTo(instance, definition)) {
      invalid(
        'projection',
        'Expected an instance of this specification; pass inputs to the specification, not the projection',
      );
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
    const decoders: Decoders<Message, unknown> = {
      decodeCommand: data => decodeCommand(commands, data),
      decodeObservation: async data => decodeObservation(fields, data),
    };
    if (!roles) {
      return decoders;
    }
    classify(built, commands, roles);
    const payloads = [...commands.keys()].filter(name => commands.get(name) !== undefined);
    return { ...decoders, ...roles, fields: new Map(fields), payloads: Object.freeze(payloads) };
  };
}
