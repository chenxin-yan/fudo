import { expression, node, term } from './model/nodes.ts';
import type { Expr, Operand, Range, Scalar } from './model/nodes.ts';
import { invalid } from './model/validate.ts';

export type { Expr, Operand, Range };

/** Start a calculation with a concrete value or an operand that may be symbolic. */
export function value<A extends Scalar>(input: Operand<A>): Expr<A> {
  return expression<A>(term(input));
}

type Clause = Operand<boolean>;
type Clauses = [Clause, Clause, ...Array<Clause>];

// Fold from the left so adding another clause preserves the original grouping and identity.
function combine(op: 'And' | 'Or', clauses: Clauses): Expr<boolean> {
  if (clauses.length < 2) {
    invalid(op, 'Expected at least two conditions');
  }
  const [first, second, ...rest] = clauses;
  let result = expression<boolean>({ _tag: op, left: term(first), right: term(second) });
  for (const next of rest) {
    result = expression<boolean>({ _tag: op, left: term(result), right: term(next) });
  }
  return result;
}

export function and(...conditions: Clauses): Expr<boolean> {
  return combine('And', conditions);
}

export function or(...conditions: Clauses): Expr<boolean> {
  return combine('Or', conditions);
}

export function implies(condition: Clause, consequence: Clause): Expr<boolean> {
  return expression<boolean>({ _tag: 'Implies', left: term(condition), right: term(consequence) });
}

export function not(value: Clause): Expr<boolean> {
  return expression<boolean>({ _tag: 'Not', operand: term(value) });
}

export function range(from: Operand<number>, to: Operand<number>): Range {
  return Object.freeze({ [node]: Object.freeze({ _tag: 'Range', from: term(from), to: term(to) } as const) });
}
