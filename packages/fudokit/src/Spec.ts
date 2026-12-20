import { Context, Effect, Pipeable, Predicate, Schema } from 'effect';

import { checkModel } from './internal/check.ts';
import { checkWrite, domainOf, InvalidModel, literalError } from './internal/domain.ts';
import { checkInitialLiterals, planInit } from './internal/init.ts';
import { assignment, declarations, Fairness, node, term } from './internal/model.ts';
import type {
  Action,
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
import type { CheckOptions } from './internal/runner.ts';

export type { Model, State, Update };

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

/** Decode the input and collect declarations afresh on each execution. */
export function define<S extends Schema.Constraint, Y extends Effect.Effect<unknown, unknown, unknown>>(
  name: string,
  input: S,
  body: (decoded: S['Type']) => Generator<Y, void, never>,
) {
  const decode = Schema.decodeEffect(input);
  const declare = Effect.fnUntraced(body);
  const build = Effect.fnUntraced(function* (encoded: S['Encoded']) {
    const decoded = yield* decode(encoded);
    const builder: Builder = { states: new Map(), init: [], actions: [], targets: [], temporal: [], invariants: [] };
    yield* Effect.provideService(declare(decoded), Builder, builder);
    if (builder.states.size === 0) {
      return yield* new InvalidModel({ path: 'states', message: 'Declare at least one state variable' });
    }
    const states = Object.freeze([...builder.states.values()]);
    const initial = planInit(states, builder.init);
    if ('_tag' in initial) {
      return yield* initial;
    }
    const data = Object.freeze({
      states,
      init: initial,
      ...(builder.terminal && { terminal: builder.terminal }),
      actions: Object.freeze([...builder.actions]),
      temporal: Object.freeze([...builder.temporal]),
      targets: Object.freeze([...builder.targets]),
      invariants: Object.freeze([...builder.invariants]),
    });
    return Object.freeze<Model>({ name, [declarations]: data });
  });
  Object.defineProperty(build, 'name', { value: name });
  return Object.freeze(Object.assign(build, { inputSchema: input } as const));
}

export const state = Effect.fnUntraced(function* <A extends Scalar>(
  name: string,
  schema: Schema.Schema<A>,
): Effect.fn.Return<State<A>, InvalidModel, BuildScope> {
  const { states } = yield* Builder;
  if (states.has(name)) {
    return yield* new InvalidModel({ path: `states.${name}`, message: 'Duplicate state name' });
  }
  const domain = domainOf(schema, `states.${name}`);
  if (domain._tag === 'InvalidModel') {
    return yield* domain;
  }
  const ref = Object.freeze({ _tag: 'State', name, domain } as const);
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

export const action = Effect.fnUntraced(function* (name: string, { when, updates, fairness }: ActionOptions) {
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
  }
  builder.actions.push(
    Object.freeze({
      name,
      ...(fairness && { fairness }),
      ...(when && { when: when[node] }),
      updates: Object.freeze([...updates]),
    }),
  );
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
export { CheckerError } from './internal/runner.ts';
export type { Report, Reachability, Progress } from './internal/check.ts';
export type { Step, Loop } from './internal/report.ts';
export type { Artifacts } from './internal/compile.ts';
export type { Evidence } from './internal/runner.ts';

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
