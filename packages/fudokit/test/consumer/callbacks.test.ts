import { Expr, Schema, Spec } from 'fudokit';
import { expect, expectTypeOf, it } from 'vite-plus/test';

const base = {
  state: { ready: Schema.boolean() },
  rules: ({ ready }: { ready: Spec.State<boolean> }) => [Spec.init(Expr.eq(ready, false))],
};
const expose = ({ ready }: { ready: Spec.State<boolean> }) => ({ ready: Spec.read(ready) });
const Gate = Spec.fragment({ ...base, expose });
const parts = () => ({ gate: Gate });
const Required = Spec.define('Required', { ...base, parts });

const requireGate = (gate: typeof Gate) => gate;
const required = (definition: typeof Required) => definition;

it('does not infer missing callbacks from the type expected by the caller', async () => {
  // @ts-expect-error the type of Gate cannot supply an omitted read
  requireGate(Spec.fragment(base));
  // @ts-expect-error the expected model type cannot supply an omitted mount
  required(Spec.define('Required', base));
  await expect(Spec.build(Required())).resolves.toMatchObject({ name: 'Required' });
});

it.each([false, true])('requires presence checks for optional callbacks (enabled: %s)', async enabled => {
  const gate = Spec.fragment({ ...base, ...(enabled && { expose }) });
  const Run = Spec.define('Run', {
    ...base,
    parts: () => ({ gate }),
    rules: (state, _, views) => {
      expectTypeOf(views.gate.ready).toEqualTypeOf<Spec.Read<boolean> | undefined>();
      return [...base.rules(state), ...(views.gate.ready ? [Spec.invariant('Ready', views.gate.ready)] : [])];
    },
  });
  const Conditional = Spec.define('Conditional', {
    input: Schema.natural(),
    state: base.state,
    ...(enabled && { parts }),
    rules: (state, _, views) => {
      expectTypeOf(views.gate?.ready).toEqualTypeOf<Spec.Read<boolean> | undefined>();
      return base.rules(state);
    },
  });
  expectTypeOf<undefined>().toExtend<Spec.StateOf<typeof Conditional>['gate']>();
  await Spec.build(Run());
  await Spec.build(Conditional(1));
});
