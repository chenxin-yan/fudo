import { Context, Effect, Pipeable, Predicate, Schema } from 'effect';

import type { CheckOptions } from './Checker.ts';
import { checkModel } from './internal/check.ts';
import { checkWrite, domainOf, InvalidModel, literalError } from './internal/domain.ts';
import { checkInitialLiterals, validateInit } from './internal/init.ts';
import { actionNode, assignment, declarations, Fairness, node, term } from './internal/model.ts';
import type {
  Action,
  ActionRef,
  Expr,
  Expression,
  Term,
  Invariant,
  Temporal,
  Model,
  Operand,
  Scalar,
  State,
  StateNode,
  Update,
} from './internal/model.ts';
import { decoders } from './internal/projection.ts';
import type { Projected, Projection } from './internal/projection.ts';

export type { ActionRef, Model, State, Update };
export type { Command, Observation, Projection } from './internal/projection.ts';

export { InvalidModel };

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

const Builder = Context.Service<BuildScope, Builder>('fudokit/Spec/Builder');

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

export const state = Effect.fnUntraced(function* <A extends Scalar, Name extends string = string>(
  name: Name,
  schema: Schema.Schema<A>,
): Effect.fn.Return<State<A, Name>, InvalidModel, BuildScope> {
  const { states } = yield* Builder;
  if (states.has(name)) {
    return yield* new InvalidModel({ path: `states.${name}`, message: 'Duplicate state name' });
  }
  const domain = domainOf(schema, `states.${name}`);
  if (domain._tag === 'InvalidModel') {
    return yield* domain;
  }
  const ref = Object.freeze({ _tag: 'State', name, schema, domain } as const);
  states.set(name, ref);
  return Object.freeze({ ...Pipeable.Prototype, [node]: ref });
});

function validateTerm(builder: Builder, root: Term, rootPath: string): InvalidModel | undefined {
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

export const init = Effect.fnUntraced(function* (predicate: Expr<boolean>) {
  const builder = yield* Builder;
  const error =
    validateTerm(builder, predicate[node], `init[${builder.init.length}]`) ?? checkInitialLiterals(predicate[node]);
  if (error) {
    return yield* error;
  }
  builder.init.push(predicate[node]);
});

export function set<A extends Scalar>(target: State<A>, value: Operand<NoInfer<A>>): Update {
  return Object.freeze({ [assignment]: Object.freeze({ target: target[node], value: term(value) }) });
}

export interface ActionOptions {
  readonly fairness?: Fairness;
  readonly when?: Expr<boolean>;
  readonly updates: ReadonlyArray<Update>;
}

const isFairness = Schema.is(Fairness);

export const action = Effect.fnUntraced(function* <Name extends string>(
  name: Name,
  { when, updates, fairness }: ActionOptions,
): Effect.fn.Return<ActionRef<Name>, InvalidModel, BuildScope> {
  const builder = yield* Builder;
  const path = `actions.${name}`;
  if (builder.actions.some(action => action.name === name)) {
    return yield* new InvalidModel({ path, message: 'Duplicate action name' });
  }
  if (fairness !== undefined && !isFairness(fairness)) {
    return yield* new InvalidModel({
      path: path + '.fairness',
      message: 'Expected weak or strong fairness, or omit the option',
    });
  }
  const guardError = when && validateTerm(builder, when[node], `${path}.when`);
  if (guardError) {
    return yield* guardError;
  }
  if (updates.length === 0) {
    return yield* new InvalidModel({ path: `${path}.updates`, message: 'Expected at least one update' });
  }
  const captured: Array<Update> = [];
  const targets = new Set<StateNode>();
  for (const [index, update] of updates.entries()) {
    const { target, value } = update[assignment];
    const at = `${path}.updates[${index}]`;
    const error =
      validateTerm(builder, target, `${at}.target`) ??
      validateTerm(builder, value, `${at}.value`) ??
      checkWrite(target, value, `${at}.value`);
    if (error) {
      return yield* error;
    }
    if (targets.has(target)) {
      return yield* new InvalidModel({ path: `${at}.target`, message: `Duplicate update for "${target.name}"` });
    }
    targets.add(target);
    // A caller may pass a mutable copy of an update. Keep only the assignment we validated.
    captured.push(Object.freeze({ [assignment]: Object.freeze({ target, value }) }));
  }
  const ref = Object.freeze({
    name,
    ...(fairness && { fairness }),
    ...(when && { when: when[node] }),
    updates: Object.freeze(captured),
  });
  builder.actions.push(ref);
  return Object.freeze({ [actionNode]: ref });
});

function namedPredicate(kind: 'invariants' | 'targets') {
  return Effect.fnUntraced(function* (name: string, predicate: Expr<boolean>) {
    const builder = yield* Builder;
    const path = kind + '.' + name;
    if (builder[kind].some(item => item.name === name)) {
      return yield* new InvalidModel({ path, message: 'Duplicate property name' });
    }
    const error = validateTerm(builder, predicate[node], path + '.predicate');
    if (error) {
      return yield* error;
    }
    builder[kind].push(Object.freeze({ name, predicate: predicate[node] }));
  });
}

export const invariant = namedPredicate('invariants');
export const reachable = namedPredicate('targets');

export type { CheckOptions };
export { CheckerError } from './Checker.ts';
export type { Finding, Step, Loop } from './Checker.ts';
export type { Report, Reachability, Progress } from './internal/check.ts';
export type { Artifacts } from './internal/compile.ts';
export type { Evidence } from './internal/evidence.ts';

export const check = Effect.fnUntraced(function* <E, R>(build: Effect.Effect<Model, E, R>, options: CheckOptions = {}) {
  const model = yield* build;
  return yield* checkModel(model, options);
});

/** Permit stuttering at the declared stop, without disabling any ordinary action. */
export const terminal = Effect.fnUntraced(function* (predicate: Expr<boolean>) {
  const builder = yield* Builder;
  if (builder.terminal) {
    return yield* new InvalidModel({ path: 'terminal', message: 'Declare one model-wide terminal condition' });
  }
  const error = validateTerm(builder, predicate[node], 'terminal');
  if (error) {
    return yield* error;
  }
  builder.terminal = predicate[node];
});

const progress = Effect.fnUntraced(function* (property: Temporal) {
  const builder = yield* Builder;
  const path = 'progress.' + property.name;
  if (builder.temporal.some(item => item.name === property.name)) {
    return yield* new InvalidModel({ path, message: 'Duplicate temporal property' });
  }
  if (property.kind === 'leadsTo') {
    const error = validateTerm(builder, property.when, path + '.when');
    if (error) {
      return yield* error;
    }
  }
  const error = validateTerm(
    builder,
    property.predicate,
    path + (property.kind === 'leadsTo' ? '.eventually' : '.predicate'),
  );
  if (error) {
    return yield* error;
  }
  builder.temporal.push(Object.freeze(property));
});

export function eventually(name: string, predicate: Expr<boolean>) {
  return progress({ name, kind: 'eventually', predicate: predicate[node] });
}

export function stabilizes(name: string, predicate: Expr<boolean>) {
  return progress({ name, kind: 'stabilizes', predicate: predicate[node] });
}

export function leadsTo(name: string, rule: { readonly when: Expr<boolean>; readonly eventually: Expr<boolean> }) {
  return progress({ name, kind: 'leadsTo', when: rule.when[node], predicate: rule.eventually[node] });
}
