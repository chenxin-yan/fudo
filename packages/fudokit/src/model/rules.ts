import { assignment, expression, node, proto, term } from './nodes.ts';
import type { Expr, Fairness, Operand, Scalar, State, StateNode, Term, Update } from './nodes.ts';
import { invalid } from './validate.ts';

const writable = Symbol('writable');
const view = Symbol('view');

export function handle(state: StateNode) {
  return Object.freeze(Object.assign({ [node]: state, [writable]: state }, proto));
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
export interface Read<A extends Scalar> extends Expr<A> {
  readonly [view]: true;
}

export function read<A extends Scalar>(target: State<A>): Read<A> {
  return Object.freeze(Object.assign({ [node]: targetOf(target), [view]: true as const }, proto));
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

type Predicate = Expr<boolean>;

// Snapshot the node, not a caller-owned expression wrapper that may be reused.
function capture(predicate: Predicate): Predicate {
  return expression<boolean>(predicate?.[node]);
}

export interface ActionOptions {
  readonly fairness?: Fairness;
  readonly when?: Predicate;
  readonly updates: ReadonlyArray<Update>;
}

function captureUpdate(path: string, write: Update) {
  const binding = write?.[assignment];
  if (!binding) {
    invalid(path, 'Expected a state update');
  }
  // Freezing a wrapper doesn't protect an inherited assignment or an accessor.
  return update(binding.target, binding.value);
}

export function captureOperation(path: string, write: Update): Update {
  // The parent may consume other properties (e.g. a guard) before declaring
  // the action. Preserve the operation's interface but always own the binding.
  const captured = captureUpdate(path, write);
  // An immutable own data binding needs no copy. Keeping the original receiver
  // matters for accessors backed by class-private fields.
  const binding: unknown = Object.getOwnPropertyDescriptor(write, assignment)?.value;
  if (
    Object.isFrozen(write) &&
    binding &&
    typeof binding === 'object' &&
    Object.isFrozen(binding) &&
    Object.getOwnPropertyDescriptor(binding, 'target')?.value === captured[assignment].target &&
    Object.getOwnPropertyDescriptor(binding, 'value')?.value === captured[assignment].value
  ) {
    return write;
  }
  const copy = { ...captured };
  Object.setPrototypeOf(copy, Reflect.getPrototypeOf(write));
  Object.defineProperties(copy, {
    ...Object.getOwnPropertyDescriptors(write),
    [assignment]: { value: captured[assignment], enumerable: true },
  });
  return Object.freeze(copy);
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
export type ActionGuard = Predicate | typeof unconditional;
export interface ActionRule<Name extends string> {
  readonly kind: 'action';
  readonly name: Name;
  readonly when: ActionGuard;
  readonly fairness: Fairness | undefined;
  readonly updates: ReadonlyArray<Update>;
}

type ExtraKeys<O> = O extends unknown ? Exclude<keyof O, keyof ActionOptions> : never;
type ExplicitGuards<O> = O extends { readonly when: infer W } ? W : never;

// All predicates share keys, even generic subtypes. A union including undefined
// has no common keys, so indexing yields never. With no explicit guards, G is
// never and keyof never includes all keys. Unlike an undefined extends G test,
// this also resolves for a narrowed generic guard in a conditional argument.
// ReturnType<typeof action> instantiates the guard as unknown.
type GuardCheck<G> = unknown extends G ? ActionOptions : Record<keyof G, ActionOptions>[keyof G];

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

export function action<Name extends string, const Options extends ActionOptions>(
  name: Name,
  options: Options & Record<ExtraKeys<Options>, never> & GuardCheck<ExplicitGuards<Options>>,
): ActionRule<Name> {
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

export function init(predicate: Predicate) {
  return Object.freeze({ kind: 'init', predicate: capture(predicate) } as const);
}

/** Permit stuttering at the declared stop, without disabling any ordinary action. */
export function terminal(predicate: Predicate) {
  return Object.freeze({ kind: 'terminal', predicate: capture(predicate) } as const);
}

export function invariant(name: string, predicate: Predicate) {
  return Object.freeze({ kind: 'invariant', name, predicate: capture(predicate) } as const);
}

export function reachable(name: string, predicate: Predicate) {
  return Object.freeze({ kind: 'reachable', name, predicate: capture(predicate) } as const);
}

export function eventually(name: string, predicate: Predicate) {
  return Object.freeze({ kind: 'eventually', name, predicate: capture(predicate) } as const);
}

export function stabilizes(name: string, predicate: Predicate) {
  return Object.freeze({ kind: 'stabilizes', name, predicate: capture(predicate) } as const);
}

export function leadsTo(name: string, rule: { readonly when: Predicate; readonly eventually: Predicate }) {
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
