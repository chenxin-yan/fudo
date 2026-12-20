import { Context, Effect, Predicate, Schema } from 'effect';

import { InvalidModel, literalError } from './domain.ts';
import { validateInit } from './init.ts';
import { actionNode, declarations, node } from './nodes.ts';
import type { Action, Expression, Invariant, Model, StateNode, Temporal, Term } from './nodes.ts';
import { decoders } from './projection.ts';
import type { Projected, Projection } from './projection.ts';

/** Opaque requirement for reusable declaration effects, supplied by define. */
export interface BuildScope {
  readonly '~fudokit/Spec/BuildScope': unique symbol;
}

interface Builder {
  readonly states: Map<string, StateNode>;
  terminal?: Expression;
  readonly init: Array<Expression>;
  readonly actions: Array<Action>;
  readonly temporal: Array<Temporal>;
  readonly targets: Array<Invariant>;
  readonly invariants: Array<Invariant>;
}

export const Builder = Context.Service<BuildScope, Builder>('fudokit/Spec/Builder');

type Declaration = Effect.Effect<unknown, unknown, unknown>;
type Body<S extends Schema.Constraint, Y extends Declaration, P> = (decoded: S['Type']) => Generator<Y, P, never>;
type Definition<
  S extends Schema.Constraint,
  Y extends Declaration,
  P extends Projection | void,
  Args extends Array<unknown>,
  Name extends string,
> = {
  readonly name: Name;
  readonly inputSchema: S;
  (
    ...args: Args
  ): Effect.Effect<
    Projected<P> & { readonly name: Name },
    InvalidModel | Schema.SchemaError | Effect.Error<Y>,
    S['DecodingServices'] | Exclude<Effect.Services<Y>, BuildScope>
  >;
};

/** Decode the input and collect declarations afresh on each execution. */
export function define<Y extends Declaration, const P extends Projection | void, Name extends string = string>(
  name: Name,
  body: Body<Schema.Void, Y, P>,
): Definition<Schema.Void, Y, P, [], Name>;
export function define<
  S extends Schema.Constraint,
  Y extends Declaration,
  const P extends Projection | void,
  Name extends string = string,
>(name: Name, input: S, body: Body<S, Y, P>): Definition<S, Y, P, [encoded: S['Encoded']], Name>;
export function define<S extends Schema.Constraint, Y extends Declaration, P extends Projection | void>(
  name: string,
  ...args: [Body<Schema.Void, Y, P>] | [S, Body<S, Y, P>]
) {
  return args.length === 1 ? definition(name, Schema.Void, args[0], true) : definition(name, args[0], args[1], false);
}

function definition<S extends Schema.Constraint, Y extends Declaration, P extends Projection | void>(
  name: string,
  input: S,
  body: Body<S, Y, P>,
  noInput: boolean,
) {
  const decode = Schema.decodeEffect(input);
  const declare = Effect.fnUntraced(body);
  const build = Effect.fnUntraced(function* (...inputs: [] | [S['Encoded']]) {
    if (noInput && inputs.length !== 0) {
      return yield* new InvalidModel({ path: 'input', message: 'This specification takes no arguments' });
    }
    const decoded = yield* decode(inputs[0]);
    const builder: Builder = { states: new Map(), init: [], actions: [], targets: [], temporal: [], invariants: [] };
    const projection = yield* Effect.provideService(declare(decoded), Builder, builder);
    if (builder.states.size === 0) {
      return yield* new InvalidModel({ path: 'states', message: 'Declare at least one state variable' });
    }
    const states = Object.freeze([...builder.states.values()]);
    const initError = validateInit(states, builder.init);
    if (initError) {
      return yield* initError;
    }
    if (projection) {
      const error = validateProjection(projection, builder);
      if (error) {
        return yield* error;
      }
    }
    const data = Object.freeze({
      states,
      init: Object.freeze([...builder.init]),
      ...(builder.terminal && { terminal: builder.terminal }),
      actions: Object.freeze([...builder.actions]),
      temporal: Object.freeze([...builder.temporal]),
      targets: Object.freeze([...builder.targets]),
      invariants: Object.freeze([...builder.invariants]),
    });
    return Object.freeze<Model>({ name, ...decoders(projection), [declarations]: data });
  });
  Object.defineProperty(build, 'name', { value: name });
  return Object.freeze(Object.assign(build, { inputSchema: input } as const));
}

function validateProjection(projection: Projection, builder: Builder) {
  const seen = new Set<Action | StateNode>();
  for (const [index, { action }] of projection.commands.entries()) {
    const ref = action[actionNode];
    if (seen.has(ref) || !builder.actions.includes(ref)) {
      return new InvalidModel({
        path: `commands[${index}]`,
        message: `Expected a unique action from this build, got "${ref.name}"`,
      });
    }
    seen.add(ref);
  }
  for (const [index, state] of projection.observations.entries()) {
    const ref = state[node];
    if (seen.has(ref) || builder.states.get(ref.name) !== ref) {
      return new InvalidModel({
        path: `observations[${index}]`,
        message: `Expected a unique state from this build, got "${ref.name}"`,
      });
    }
    seen.add(ref);
  }
}

export function validateTerm(builder: Builder, root: Term, rootPath: string): InvalidModel | undefined {
  const pending = [{ expr: root, path: rootPath }];
  const seen = new Set<Expression>();
  // Push right before left so a shared invalid reference reports its first use.
  while (pending.length) {
    const item = pending.pop();
    if (!item) {
      break;
    }
    const { expr, path } = item;
    if (!Predicate.isObjectKeyword(expr)) {
      const error = literalError(expr, path);
      if (error) {
        return error;
      }
      continue;
    }
    if (seen.has(expr)) {
      continue;
    }
    seen.add(expr);
    switch (expr._tag) {
      case 'State':
        if (builder.states.get(expr.name) !== expr) {
          return new InvalidModel({ path, message: `State "${expr.name}" belongs to a different build` });
        }
        break;
      case 'Not':
        pending.push({ expr: expr.operand, path: path + '.operand' });
        break;
      case 'InSet':
        if (expr.set._tag === 'Range') {
          pending.push({ expr: expr.set.to, path: path + '.to' }, { expr: expr.set.from, path: path + '.from' });
        } else {
          for (const value of expr.set.values) {
            const error = literalError(value, path);
            if (error) {
              return error;
            }
          }
        }
        pending.push({ expr: expr.operand, path: path + '.operand' });
        break;
      default:
        pending.push({ expr: expr.right, path: path + '.right' }, { expr: expr.left, path: path + '.left' });
    }
  }
}
