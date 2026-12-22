import { Spec } from 'fudokit';
import type { Expr } from 'fudokit';
import { and, implies, not, or, range, value } from 'fudokit/expr';
import type { Expr as Expression, Operand, Range } from 'fudokit/expr';
import { expectTypeOf, it } from 'vite-plus/test';

type Phase = 'idle' | 'done';
declare const phase: Spec.State<Phase>;
declare const prior: Spec.Read<Phase>;
declare const idle: Expression<'idle'>;
declare const count: Spec.State<number>;
declare const limit: Spec.Read<number>;
declare const step: Operand<number>;
declare const narrowChoice: Expression<'idle'> | Expression<'done'>;
declare const upper: Spec.State<number, 'upper'>;
declare const lower: Spec.State<number, 'lower'>;
declare const high: boolean;

export function increment<T extends number>(x: Expression<T>) {
  return x.add(1);
}

export function matches<T extends string>(expected: T, actual: Expression<T>) {
  return [value<T>(expected).eq(actual), actual.eq(expected), actual.neq(expected)];
}

it('chains numeric methods across handles, reads and lifted operands', () => {
  expectTypeOf<Operand<number>>().toEqualTypeOf<Expr.Operand<number>>();
  expectTypeOf<Range>().toEqualTypeOf<Expr.Range>();
  const remaining = value(100).sub(count);
  const next = count.add(value(step)).mul(limit);
  expectTypeOf(remaining).toEqualTypeOf<Expression<number>>();
  expectTypeOf(next).toEqualTypeOf<Expr.Expr<number>>();
  expectTypeOf(Spec.set(count, next)).toEqualTypeOf<Spec.Update>();
  const bounded = and(count.gte(0), next.lte(limit));
  const allowed = or(remaining.lt(limit), limit.inSet(range(count, 100)));
  expectTypeOf(implies(bounded, not(allowed))).toEqualTypeOf<Expression<boolean>>();

  // @ts-expect-error Arithmetic takes numeric operands, not predicates.
  count.add(bounded);
  expectTypeOf(next.gt(0)).not.toHaveProperty('lt');
  // @ts-expect-error Only numbers admit range membership.
  prior.inSet(range(0, 1));
  // @ts-expect-error Set elements must be concrete values.
  count.inSet([limit]);
});

it('preserves literal domains without granting write access', () => {
  expectTypeOf(count.eq(high ? upper : lower)).toEqualTypeOf<Expression<boolean>>();
  expectTypeOf(count.neq(high ? lower : upper)).toEqualTypeOf<Expression<boolean>>();
  // @ts-expect-error A choice of narrower symbolic operands cannot widen their domains.
  phase.eq(narrowChoice);
  expectTypeOf(phase.eq(prior)).toEqualTypeOf<Expression<boolean>>();
  expectTypeOf(prior.neq('done')).toEqualTypeOf<Expression<boolean>>();
  expectTypeOf(value(phase).inSet(['idle'] as const)).toEqualTypeOf<Expression<boolean>>();
  expectTypeOf(Spec.set(phase, prior)).toEqualTypeOf<Spec.Update>();
  expectTypeOf(phase).not.toExtend<Spec.State<string>>();

  // @ts-expect-error Equality cannot widen the domain to include a typo.
  phase.eq('busy');
  // @ts-expect-error Expressions must agree on the full domain, even if they overlap.
  prior.neq(idle);
  // @ts-expect-error Lifting a read must preserve its literal domain.
  value(prior).inSet(['idle', 'busy']);
  // @ts-expect-error A fragment read is not a write target.
  Spec.set(prior, 'done');
  // @ts-expect-error Lifting a fragment read must not grant write access.
  Spec.set(value(prior), 'done');
  // @ts-expect-error A derived expression is not a write target.
  Spec.set(count.add(1), 0);
  // @ts-expect-error The right operand cannot widen the write target.
  Spec.set(phase, 'busy');
});
