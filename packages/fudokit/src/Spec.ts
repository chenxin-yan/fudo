import { Effect, Pipeable, Schema } from 'effect';

import type { CheckOptions } from './Checker.ts';
import { Builder, validateTerm } from './model/builder.ts';
import type { BuildScope } from './model/builder.ts';
import { checkWrite, domainOf, InvalidModel } from './model/domain.ts';
import { checkInitialLiterals } from './model/init.ts';
import { actionNode, assignment, Fairness, node, term } from './model/nodes.ts';
import type { ActionRef, Expr, Model, Operand, Scalar, State, StateNode, Temporal, Update } from './model/nodes.ts';
import { checkModel } from './verification/check.ts';

export { define } from './model/builder.ts';
export { InvalidModel };
export type { ActionRef, BuildScope, CheckOptions, Model, State, Update };
export type { Command, Observation, Projection } from './model/projection.ts';
export { CheckerError } from './Checker.ts';
export type { Evidence, Step, Loop } from './Checker.ts';
export type { Artifacts } from './tla/compile.ts';
export type { Finding, Report, Reachability, Progress } from './verification/report.ts';

export const state = /* @__PURE__ */ Effect.fnUntraced(function* <A extends Scalar, Name extends string = string>(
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

export const init = /* @__PURE__ */ Effect.fnUntraced(function* (predicate: Expr<boolean>) {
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

const isFairness = /* @__PURE__ */ Schema.is(Fairness);

export const action = /* @__PURE__ */ Effect.fnUntraced(function* <Name extends string>(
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

export const invariant = /* @__PURE__ */ namedPredicate('invariants');
export const reachable = /* @__PURE__ */ namedPredicate('targets');

/** Permit stuttering at the declared stop, without disabling any ordinary action. */
export const terminal = /* @__PURE__ */ Effect.fnUntraced(function* (predicate: Expr<boolean>) {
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

const progress = /* @__PURE__ */ Effect.fnUntraced(function* (property: Temporal) {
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

export const check = /* @__PURE__ */ Effect.fnUntraced(function* <E, R>(
  build: Effect.Effect<Model, E, R>,
  options: CheckOptions = {},
) {
  const model = yield* build;
  return yield* checkModel(model, options);
});
