import { Function } from 'effect';

import { expression, node, term } from './internal/model.ts';
import type { BinaryOp, Expr, Operand, Range, Scalar } from './internal/model.ts';

export type { Expr, Operand, Range };

type Binary<A extends Scalar, B extends Scalar> = {
  (right: Operand<A>): (left: Operand<A>) => Expr<B>;
  (left: Operand<A>, right: Operand<A>): Expr<B>;
};

function binary<A extends Scalar, B extends Scalar>(op: BinaryOp): Binary<A, B> {
  return Function.dual(2, (left: Operand<A>, right: Operand<A>) =>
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
} = binary<Scalar, boolean>('Eq');

export const lt = binary<number, boolean>('Lt');
export const lte = binary<number, boolean>('Lte');
export const gt = binary<number, boolean>('Gt');
export const gte = binary<number, boolean>('Gte');
export const add = binary<number, number>('Add');
export const sub = binary<number, number>('Sub');
export const mul = binary<number, number>('Mul');
export const and = binary<boolean, boolean>('And');
export const or = binary<boolean, boolean>('Or');
export const implies = binary<boolean, boolean>('Implies');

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
} = Function.dual(2, (value: Operand<Scalar>, set: Range | ReadonlyArray<Scalar>) =>
  expression<boolean>({
    _tag: 'InSet',
    operand: term(value),
    set: node in set ? set[node] : Object.freeze({ _tag: 'Values', values: Object.freeze([...set]) }),
  }),
);
