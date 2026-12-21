export function isObject<T>(value: T): value is T & object {
  return typeof value === 'object' && value !== null;
}

type Step<A, B> = (value: A) => B;
type AnyStep = Step<never, unknown>;
type Chain<A, Steps extends Array<unknown>> = Steps extends [Step<never, infer B>, ...infer Rest]
  ? [Step<A, B>, ...Chain<B, Rest>]
  : Steps;

// Overloads contextually type inline callbacks. In longer chains, each output feeds the next step.
function pipe<A>(this: A): A;
function pipe<A, B>(this: A, ab: Step<A, B>): B;
function pipe<A, B, C>(this: A, ab: Step<A, B>, bc: Step<B, C>): C;
function pipe<A, B, C, D>(this: A, ab: Step<A, B>, bc: Step<B, C>, cd: Step<C, D>): D;
function pipe<A, B, C, D, E>(this: A, ab: Step<A, B>, bc: Step<B, C>, cd: Step<C, D>, de: Step<D, E>): E;
function pipe<A, B, C, D, E, const Tail extends [AnyStep, ...Array<AnyStep>]>(
  this: A,
  ab: Step<A, B>,
  bc: Step<B, C>,
  cd: Step<C, D>,
  de: Step<D, E>,
  ...tail: Tail & Chain<E, Tail>
): Tail extends [...Array<unknown>, Step<never, infer Last>] ? Last : unknown;
function pipe(this: unknown, ...steps: Array<Step<unknown, unknown>>) {
  return steps.reduce((value, step) => step(value), this);
}

export const proto = Object.freeze({ pipe });
type Pipeable = typeof proto;

export const node = Symbol('fudokit/Expr');
declare const result: unique symbol;
declare const accepts: unique symbol;

export type Scalar = boolean | number | string;
export type Operand<A extends Scalar> = A | Expr<A>;

export interface Expr<A extends Scalar> extends Pipeable {
  readonly [result]?: A;
  readonly [node]: Expression;
}

// A write target cannot be widened by a fragment that accepts a broader type.
export interface State<A extends Scalar, Name extends string = string> extends Expr<A> {
  readonly [accepts]?: (value: A) => void;
  readonly [node]: StateNode & { readonly name: Name; readonly witnessType?: A };
}

export interface Bound {
  readonly op: '<' | '<=' | '>' | '>=';
  readonly value: number;
}

export type Domain =
  | { readonly _tag: 'Boolean' }
  | { readonly _tag: 'Integer'; readonly bounds: ReadonlyArray<Bound> }
  | { readonly _tag: 'Literals'; readonly values: ReadonlyArray<Scalar> };

export interface StateNode {
  readonly _tag: 'State';
  readonly name: string;
  readonly domain: Domain;
}

export interface Range {
  readonly [node]: RangeNode;
}

interface RangeNode {
  readonly _tag: 'Range';
  readonly from: Term;
  readonly to: Term;
}

export type BinaryOp = 'Eq' | 'Add' | 'Sub' | 'Mul' | 'Lt' | 'Lte' | 'Gt' | 'Gte' | 'And' | 'Or' | 'Implies';

export type Term = Scalar | Expression;
export type Expression =
  | StateNode
  | { readonly _tag: 'Not'; readonly operand: Term }
  | {
      readonly _tag: 'InSet';
      readonly operand: Term;
      readonly set: RangeNode | { readonly _tag: 'Values'; readonly values: ReadonlyArray<Scalar> };
    }
  | { readonly _tag: BinaryOp; readonly left: Term; readonly right: Term };

export function term(value: Operand<Scalar>): Term {
  return isObject(value) ? value[node] : value;
}

export function expression<A extends Scalar>(value: Expression): Expr<A> {
  return Object.freeze({ ...proto, [node]: Object.freeze(value) });
}

export const assignment = Symbol('fudokit/Update');

export interface Update {
  readonly [assignment]: { readonly target: StateNode; readonly value: Term };
}

export type Fairness = 'weak' | 'strong';
export type Temporal = { readonly name: string; readonly predicate: Expression } & (
  | { readonly kind: 'eventually' | 'stabilizes' }
  | { readonly kind: 'leadsTo'; readonly when: Expression }
);

export interface Action {
  readonly fairness?: Fairness;
  readonly name: string;
  readonly when?: Expression;
  readonly updates: ReadonlyArray<Update>;
}

export interface Invariant {
  readonly name: string;
  readonly predicate: Expression;
}

export const declarations = Symbol('fudokit/Model');

export interface Model {
  readonly name: string;
  readonly [declarations]: {
    readonly states: ReadonlyArray<StateNode>;
    readonly terminal?: Expression;
    readonly init: ReadonlyArray<Term>;
    readonly actions: ReadonlyArray<Action>;
    readonly temporal: ReadonlyArray<Temporal>;
    readonly targets: ReadonlyArray<Invariant>;
    readonly invariants: ReadonlyArray<Invariant>;
  };
}
