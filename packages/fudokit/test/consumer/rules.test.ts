import { Schema, Spec } from 'fudokit';
import { expect, it } from 'vite-plus/test';

// The consumer project emits declarations for this inferred rule list.
export function counterRules({ count }: { readonly count: Spec.State<number> }) {
  const current = { ...count };
  const view = { ...Spec.read(count) };
  const next = { ...view.add(1) };
  return [Spec.init(current.eq(0)), Spec.invariant('Bounded', next.lte(10))];
}

it('keeps symbolic methods on copies of handles, reads and derived values', async () => {
  const Counter = Spec.define('Counter', { state: { count: Schema.natural() }, rules: counterRules });
  expect((await Spec.build(Counter())).name).toBe('Counter');
});
