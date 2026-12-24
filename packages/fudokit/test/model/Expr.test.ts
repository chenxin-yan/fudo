import { expect, expectTypeOf, it } from 'vite-plus/test';

import { and, implies, not, or, range, value } from '../../src/Expr.ts';
import type { Expr, Operand } from '../../src/Expr.ts';
import { node } from '../../src/model/nodes.ts';

it('keeps the previous operand on the left through type-changing chains', () => {
  const n = value(2).add(3);
  const withinLimit = n.sub(4).mul(2).add(1).lte(3);
  const predicate = implies(not(withinLimit.eq(true)), false);
  expectTypeOf(predicate).toEqualTypeOf<Expr<boolean>>();
  const sum = { _tag: 'Add', left: 2, right: 3 };
  const difference = { _tag: 'Sub', left: sum, right: 4 };
  const product = { _tag: 'Mul', left: difference, right: 2 };
  const limit = { _tag: 'Lte', left: { _tag: 'Add', left: product, right: 1 }, right: 3 };
  expect(predicate[node]).toEqual({
    _tag: 'Implies',
    left: { _tag: 'Not', operand: { _tag: 'Eq', left: limit, right: true } },
    right: false,
  });
  expect(n.inSet(range(1, 5))[node]).toEqual({ _tag: 'InSet', operand: sum, set: { _tag: 'Range', from: 1, to: 5 } });
});

const remaining = (amount: Operand<number>) => value(amount).sub(1);

it('lifts concrete and symbolic operands without introducing extra nodes', () => {
  const amount = value(2).add(3);
  expect(remaining(5)[node]).toEqual({ _tag: 'Sub', left: 5, right: 1 });
  expect(remaining(amount)[node]).toEqual({ _tag: 'Sub', left: amount[node], right: 1 });
});

it('folds multiple logical operands from the left in declaration order', () => {
  const a = value(2).gt(1);
  const b = value(3).lt(4);
  expect(and(a, b, true, false)[node]).toEqual(and(and(and(a, b), true), false)[node]);
  expect(or(a, b, true, false)[node]).toEqual(or(or(or(a, b), true), false)[node]);
  expectTypeOf<[boolean]>().not.toExtend<Parameters<typeof and>>();
  expectTypeOf<[boolean]>().not.toExtend<Parameters<typeof or>>();
});

it('captures set choices without retaining the original array', () => {
  const choices = [1, 2];
  const test = value(1).add(1).inSet(choices);
  choices.length = 0;
  expect(test[node]).toMatchObject({ _tag: 'InSet', set: { _tag: 'Values', values: [1, 2] } });
});

it('does not widen literal or boolean operands in comparisons', () => {
  type Phase = 'ready' | 'done';
  const phase = value<Phase>('ready');
  const flag = value<boolean>(false);
  const ready = value<'ready'>('ready');
  const yes = value<true>(true);
  expectTypeOf(phase.eq('ready')).toEqualTypeOf<Expr<boolean>>();
  // @ts-expect-error The literal is outside the phase domain.
  phase.eq('redy');
  // @ts-expect-error Boolean expression domains must match even for a single truth value.
  flag.eq(yes);
  // @ts-expect-error Only concrete literals can narrow the phase domain.
  phase.eq(ready);
  // @ts-expect-error Inequality requires the same domain agreement as equality.
  phase.neq(ready);
});
