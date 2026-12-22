import { expression, node, term } from './model/nodes.ts';
import type { BinaryOp, Expr, Operand, Range, Scalar } from './model/nodes.ts';

export type { Expr, Operand, Range };

/** Start a calculation with a concrete value or an operand that may be symbolic. */
export function value<A extends Scalar>(input: Operand<A>): Expr<A> {
  return expression<A>(term(input));
}

function dual<L, R, V>(fn: (left: L, right: R) => V) {
  function apply(right: R): (left: L) => V;
  function apply(left: L, right: R): V;
  function apply(...args: [R] | [L, R]) {
    return args.length === 1 ? (left: L) => fn(left, args[0]) : fn(...args);
  }
  return apply;
}

function binary<A extends Scalar, B extends Scalar>(op: BinaryOp) {
  return dual((left: Operand<A>, right: Operand<A>) =>
    expression<B>({ _tag: op, left: term(left), right: term(right) }),
  );
}

// Literals may be a subset of the reference's domain. Two expressions must agree.
type Compatible<A, B> = B extends Expr<infer C> ? ([A, C] extends [C, A] ? B : never) : B extends A ? B : never;
type Comparable<A, B> = [B] extends [Compatible<A, B>] ? unknown : never;

export const eq: {
  <const B extends Operand<Scalar>>(right: B): <A extends Scalar>(left: Expr<A> & Comparable<A, B>) => Expr<boolean>;
  <A extends Scalar, const B extends Operand<Scalar>>(
    left: Expr<A>,
    right: B & Comparable<NoInfer<A>, B>,
  ): Expr<boolean>;
  <A extends Scalar>(left: NoInfer<A>, right: Expr<A>): Expr<boolean>;
} = /* @__PURE__ */ binary<Scalar, boolean>('Eq');

export const lt = /* @__PURE__ */ binary<number, boolean>('Lt');
export const lte = /* @__PURE__ */ binary<number, boolean>('Lte');
export const gt = /* @__PURE__ */ binary<number, boolean>('Gt');
export const gte = /* @__PURE__ */ binary<number, boolean>('Gte');
export const add = /* @__PURE__ */ binary<number, number>('Add');
export const sub = /* @__PURE__ */ binary<number, number>('Sub');
export const mul = /* @__PURE__ */ binary<number, number>('Mul');
export const and = /* @__PURE__ */ binary<boolean, boolean>('And');
export const or = /* @__PURE__ */ binary<boolean, boolean>('Or');
export const implies = /* @__PURE__ */ binary<boolean, boolean>('Implies');

export function not(value: Operand<boolean>): Expr<boolean> {
  return expression({ _tag: 'Not', operand: term(value) });
}

export function range(from: Operand<number>, to: Operand<number>): Range {
  return Object.freeze({ [node]: Object.freeze({ _tag: 'Range', from: term(from), to: term(to) } as const) });
}

export const inSet: {
  <const B extends Scalar>(
    set: ReadonlyArray<B>,
  ): <A extends Scalar>(value: Expr<A> & ([B] extends [A] ? unknown : never)) => Expr<boolean>;
  <A extends Scalar>(value: Expr<A>, set: ReadonlyArray<NoInfer<A>>): Expr<boolean>;
  (set: Range): (value: Operand<number>) => Expr<boolean>;
  (value: Operand<number>, set: Range): Expr<boolean>;
} = /* @__PURE__ */ dual((value: Operand<Scalar>, set: Range | ReadonlyArray<Scalar>) =>
  expression<boolean>({
    _tag: 'InSet',
    operand: term(value),
    set: node in set ? set[node] : Object.freeze({ _tag: 'Values', values: Object.freeze([...set]) }),
  }),
);
