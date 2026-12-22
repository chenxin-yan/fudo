import { Schema, Spec } from 'fudokit';
import { expect, it } from 'vitest';

export const completedChecks = (error: Spec.ModelCheckError) => error.partial;
export const safety = (error: Spec.ModelCheckError) => error.partial.safety;
export const states = (error: Spec.ModelCheckError) =>
  'trace' in error.partial.safety ? error.partial.safety.trace.map(step => step.state) : [];
export const provider = (error: Spec.ModelCheckError) =>
  error.partial.safety.evidence._tag === 'TlaTs' ? error.partial.safety.evidence : undefined;
export const progress = (error: Spec.ModelCheckError) => error.partial.progress;
export const targets = (error: Spec.ModelCheckError) => error.partial.reachability;

// The consumer project emits declarations for this inferred rule list.
export function counterRules({ count }: { readonly count: Spec.State<number> }) {
  const current = { ...count };
  const view = { ...Spec.read(count) };
  const next = { ...view.add(1) };
  return [Spec.init(current.eq(0)), Spec.invariant('Bounded', next.lte(10))];
}

it('exposes arithmetic only on numeric values at runtime', async () => {
  const Model = Spec.define('Types', {
    state: { n: Schema.literals(1, 2), flag: Schema.boolean(), phase: Schema.literals('ready', 'done') },
    rules: ({ n, flag, phase }) => {
      expect('add' in n).toBe(true);
      expect('add' in Spec.read(n)).toBe(true);
      expect('add' in n.add(1)).toBe(true);
      expect('add' in flag).toBe(false);
      expect('add' in Spec.read(phase)).toBe(false);
      expect('add' in n.eq(1)).toBe(false);
      return [Spec.init(n.eq(1)), Spec.init(flag.eq(false)), Spec.init(phase.eq('ready'))];
    },
  });
  await Spec.build(Model());
});

it('keeps symbolic methods on copies of handles, reads and derived values', async () => {
  const Counter = Spec.define('Counter', { state: { count: Schema.natural() }, rules: counterRules });
  expect((await Spec.build(Counter())).name).toBe('Counter');
});
