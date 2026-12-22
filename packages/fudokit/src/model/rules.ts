import { assignment, expression, node, operatorsFor, term } from './nodes.ts';
import type { Expr, Expression, Fairness, Operand, Scalar, State, StateNode, Term, Update } from './nodes.ts';
import { invalid } from './validate.ts';

const writable = Symbol('writable');
const view = Symbol('view');

export function handle(state: StateNode) {
  return Object.freeze({ ...operatorsFor(state), [node]: state, [writable]: state });
}

function targetOf<A extends Scalar>(target: State<A>) {
  if (
    typeof target !== 'object' ||
    target === null ||
    view in target ||
    !(writable in target) ||
    target[writable] !== target[node]
  ) {
    invalid('state', 'Expected a writable state handle');
  }
  return target[node];
}

/** A fragment can share a state expression without sharing its write capability. */
export type Read<A extends Scalar> = Expr<A> & {
  readonly [node]: Expression;
  readonly [view]: true;
};

export function read<A extends Scalar>(target: State<A>): Read<A>;
export function read<A extends Scalar>(target: State<A>) {
  const state = targetOf(target);
  return Object.freeze({ ...operatorsFor(state), [node]: state, [view]: true as const });
}

// Plain --strict can infer an omitted view as an optional undefined key.
// Assembly still rejects an explicitly present undefined value.
export type Views = Readonly<Record<string, Read<Scalar> | ((...args: Array<never>) => Update) | undefined>>;

export function isRead(value: unknown): value is Read<Scalar> {
  return typeof value === 'object' && value !== null && view in value && !(writable in value);
}

function update(target: StateNode, value: Term): Update {
  return Object.freeze({ [assignment]: Object.freeze({ target, value }) });
}

export function set<A extends Scalar>(target: State<A>, value: Operand<NoInfer<A>>): Update {
  return update(targetOf(target), term(value));
}

// Snapshot the node, not a caller-owned expression wrapper that may be reused.
function capture(predicate: Expr<boolean>): Expr<boolean> {
  return expression<boolean>(predicate?.[node]);
}

export interface ActionOptions {
  readonly fairness?: Fairness;
  readonly when?: Expr<boolean>;
  readonly updates: ReadonlyArray<Update>;
}

// Updates are data, not extensible containers. Keep the immutable assignment
// identity so assembly can recognize writes issued by a fragment operation.
export function captureUpdate(path: string, write: Update): Update {
  const binding = write?.[assignment];
  if (
    !binding ||
    !Object.isFrozen(binding) ||
    Object.getPrototypeOf(write) !== Object.prototype ||
    Reflect.ownKeys(write).length !== 1 ||
    !Object.hasOwn(write, assignment)
  ) {
    invalid(path, 'Return a plain Spec.set update; declare guards on the action');
  }
  return Object.freeze({ [assignment]: binding });
}

export function captureUpdates(name: string, updates: ReadonlyArray<Update>) {
  if (!Array.isArray(updates) || updates.length === 0) {
    invalid(`actions.${name}.updates`, 'Expected at least one update');
  }
  const writes = Array.from(updates, (write: Update, index) =>
    captureUpdate(`actions.${name}.updates[${index}]`, write),
  );
  return Object.freeze(writes);
}

// Undefined is never a valid replacement for a guard, even on a spread copy.
export const unconditional = Symbol('unconditional');
export interface ActionRule<Name extends string> {
  readonly kind: 'action';
  readonly name: Name;
  readonly when: Expr<boolean> | typeof unconditional;
  readonly fairness: Fairness | undefined;
  readonly updates: ReadonlyArray<Update>;
}

export function validateActionKeys(
  name: string,
  options: ActionOptions | ActionRule<string>,
  source: 'options' | 'rule',
) {
  for (const key of Object.keys(options)) {
    if (source === 'rule' && (key === 'kind' || key === 'name')) {
      continue;
    }
    if (key !== 'updates' && key !== 'when' && key !== 'fairness') {
      invalid(`actions.${name}.${key}`, 'Unknown action option');
    }
  }
}

export function action<Name extends string>(name: Name, options: ActionOptions): ActionRule<Name> {
  validateActionKeys(name, options, 'options');
  const { updates, when, fairness } = options;
  if ('when' in options && when === undefined) {
    invalid(`actions.${name}.when`, 'Omit the guard for an unconditional action');
  }
  // Capture now, not after rules() returns: callers may reuse a list or a copied update.
  return Object.freeze({
    kind: 'action',
    name,
    when: when === undefined ? unconditional : capture(when),
    fairness,
    updates: captureUpdates(name, updates),
  } as const);
}

export function init(predicate: Expr<boolean>) {
  return Object.freeze({ kind: 'init', predicate: capture(predicate) } as const);
}

/** Permit stuttering at the declared stop, without disabling any ordinary action. */
export function terminal(predicate: Expr<boolean>) {
  return Object.freeze({ kind: 'terminal', predicate: capture(predicate) } as const);
}

export function invariant(name: string, predicate: Expr<boolean>) {
  return Object.freeze({ kind: 'invariant', name, predicate: capture(predicate) } as const);
}

export function reachable(name: string, predicate: Expr<boolean>) {
  return Object.freeze({ kind: 'reachable', name, predicate: capture(predicate) } as const);
}

export function eventually(name: string, predicate: Expr<boolean>) {
  return Object.freeze({ kind: 'eventually', name, predicate: capture(predicate) } as const);
}

export function stabilizes(name: string, predicate: Expr<boolean>) {
  return Object.freeze({ kind: 'stabilizes', name, predicate: capture(predicate) } as const);
}

export function leadsTo(name: string, rule: { readonly when: Expr<boolean>; readonly eventually: Expr<boolean> }) {
  return Object.freeze({
    kind: 'leadsTo',
    name,
    when: capture(rule.when),
    predicate: capture(rule.eventually),
  } as const);
}

export type Rule = ReturnType<
  | typeof action
  | typeof init
  | typeof terminal
  | typeof invariant
  | typeof reachable
  | typeof eventually
  | typeof stabilizes
  | typeof leadsTo
>;
