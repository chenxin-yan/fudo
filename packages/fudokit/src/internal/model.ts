import { Pipeable, Predicate, Schema } from 'effect';

export const node = Symbol('fudokit/Expr');
declare const result: unique symbol;
declare const accepts: unique symbol;

export type Scalar = boolean | number | string;
export type Operand<A extends Scalar> = A | Expr<A>;

export interface Expr<A extends Scalar> extends Pipeable.Pipeable {
  readonly [result]?: A;
  readonly [node]: Expression;
}

// A write target cannot be widened by a fragment that accepts a broader type.
export interface State<A extends Scalar> extends Expr<A> {
  readonly [accepts]?: (value: A) => void;
  readonly [node]: StateNode;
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
  return Predicate.isObjectKeyword(value) ? value[node] : value;
}

export function expression<A extends Scalar>(value: Expression): Expr<A> {
  return Object.freeze({ ...Pipeable.Prototype, [node]: Object.freeze(value) });
}

export const assignment = Symbol('fudokit/Update');

export interface Update {
  readonly [assignment]: { readonly target: StateNode; readonly value: Term };
}

export const Fairness = Schema.Literals(['weak', 'strong']);
export type Fairness = typeof Fairness.Type;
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
