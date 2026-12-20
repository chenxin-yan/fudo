import { Schema } from 'effect';
import type { Effect, Types } from 'effect';

import { actionNode, node } from './nodes.ts';
import type { ActionRef, Model, StateNode } from './nodes.ts';

interface Binding {
  readonly action: ActionRef;
  readonly payload?: Schema.Constraint;
}

interface Observable {
  readonly [node]: StateNode;
}

export interface Projection {
  readonly commands: ReadonlyArray<Binding>;
  readonly observations: ReadonlyArray<Observable>;
}

type Name<T> = T extends Binding
  ? T['action'][typeof actionNode]['name']
  : T extends Observable
    ? T[typeof node]['name']
    : never;

// A list, a choice of tuples, or even one computed name cannot promise a fixed key set.
type Varies<K extends string> = Record<never, never> extends Record<K, true> ? true : Types.IsUnion<K>;
type Dynamic<T extends ReadonlyArray<Binding | Observable>> = number extends T['length']
  ? true
  : Types.IsUnion<T> | { [I in keyof T]: Varies<Name<T[I]>> }[number];

type Case<B extends Binding> = B extends { readonly payload: infer S extends Schema.Constraint }
  ? Types.IsUnion<S['~type.optionality']> extends true
    ? unknown
    : Schema.Struct.Type<{ name: Schema.Literal<Name<B>>; payload: S }>
  : 'payload' extends keyof B
    ? unknown
    : { readonly name: Name<B> };

type Services<B extends Binding> = B extends { readonly payload?: infer S extends Schema.Constraint }
  ? S['DecodingServices']
  : never;
type Commands<T extends Projection['commands']> = true extends Dynamic<T> ? unknown : Case<T[number]>;
type Observations<T extends Projection['observations']> =
  true extends Dynamic<T>
    ? unknown
    : T extends readonly []
      ? Readonly<Record<string, never>>
      : { readonly [Ref in T[number] as Name<Ref>]: Ref[typeof node]['schema']['Type'] };

export type Projected<P extends Projection | void> = [P] extends [Projection]
  ? Model<Commands<P['commands']>, Observations<P['observations']>, Services<P['commands'][number]>>
  : [P] extends [void]
    ? Model<never, never, never>
    : Model<unknown, unknown, Services<Exclude<P, void>['commands'][number]>>;

type Definition = (...args: Array<never>) => Effect.Effect<Model, unknown, unknown>;
export type Command<D extends Definition> = Effect.Success<ReturnType<D>> extends Model<infer C> ? C : never;
export type Observation<D extends Definition> =
  Effect.Success<ReturnType<D>> extends Model<unknown, infer O> ? O : never;

export function decoders(projection: Projection | void) {
  const commands = projection?.commands.map(({ action, payload }) => {
    const name = Schema.Literal(action[actionNode].name);
    return payload ? Schema.Struct({ name, payload }) : Schema.Struct({ name });
  });
  // Each observation is required, even when its scalar schema was also used as an optional struct field.
  const fields = projection?.observations.map(
    ({ [node]: ref }) => [ref.name, Schema.Union([Schema.toType(ref.schema)])] as const,
  );
  // Schema.Struct({}) also accepts objects with arbitrary keys.
  const observation = fields?.length
    ? Schema.Struct(Object.fromEntries(fields))
    : Schema.Record(Schema.String, Schema.Never);
  return {
    decodeCommand: Schema.decodeUnknownEffect(commands?.length ? Schema.Union(commands) : Schema.Never, {
      onExcessProperty: 'error',
    }),
    decodeObservation: Schema.decodeUnknownEffect(projection ? observation : Schema.Never, {
      onExcessProperty: 'error',
    }),
  };
}
