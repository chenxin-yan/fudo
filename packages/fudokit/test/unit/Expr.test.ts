import { expect, expectTypeOf, it } from 'vite-plus/test';

import { add, eq, implies, inSet, lte, mul, not, range, sub } from '../../src/Expr.ts';
import type { Expr } from '../../src/Expr.ts';
import { node } from '../../src/model/nodes.ts';

it('passes the previous operand through type-changing expression chains in order', () => {
  const n = add(2, 3);
  const predicate = n.pipe(sub(4), mul(2), add(1), lte(3), eq(true), not, implies(false));
  const withinLimit = lte(add(mul(sub(n, 4), 2), 1), 3);
  expectTypeOf(predicate).toEqualTypeOf<Expr<boolean>>();
  expect(predicate).toEqual(implies(not(eq(withinLimit, true)), false));
  expect(n.pipe(inSet(range(1, 5)))).toEqual(inSet(n, range(1, 5)));
});

it('captures set choices without retaining the original array', () => {
  const choices = [1, 2];
  const test = add(1, 1).pipe(inSet(choices));
  choices.length = 0;
  expect(test[node]).toMatchObject({ _tag: 'InSet', set: { _tag: 'Values', values: [1, 2] } });
});

it('does not widen literal, boolean or branded operands in comparisons', () => {
  type Phase = 'ready' | 'done';
  type Id = number & { readonly id: unique symbol };
  const misspelled = eq('redy');
  const unbranded = inSet([1]);
  expectTypeOf<Parameters<typeof misspelled<Phase>>[0]>().toBeNever();
  expectTypeOf<Parameters<typeof unbranded<Id>>[0]>().toBeNever();
  expectTypeOf<Parameters<typeof eq<Id, number>>[1]>().toBeNever();
  expectTypeOf<Parameters<typeof eq<boolean, Expr<true>>>[1]>().toBeNever();
  expectTypeOf<Parameters<typeof eq<Phase, Expr<'ready'>>>[1]>().toBeNever();
});
