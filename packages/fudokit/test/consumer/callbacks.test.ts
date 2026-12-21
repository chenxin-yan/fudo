import { Expr, Schema, Spec } from 'fudokit';
import { Tlc } from 'fudokit/checker/tlc';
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

it.each(['direct', 'copied'])('never treats an absent optional read as an unconditional %s guard', async mode => {
  function model(enabled: boolean) {
    const gate = Spec.fragment({ ...base, ...(enabled && { expose }) });
    const Run = Spec.define('Run', {
      state: { n: Schema.natural() },
      parts: () => ({ gate }),
      rules: ({ n }, _, views) => {
        const updates = [Spec.set(n, n)];
        const init = Spec.init(Expr.eq(n, 0));
        if (mode === 'direct') {
          // @ts-expect-error an explicitly supplied guard requires a present read
          return [init, Spec.action('Go', { when: views.gate.ready, updates })];
        }
        // @ts-expect-error copies cannot silently replace a guard with undefined
        const copy: Spec.Rule = { ...Spec.action('Go', { updates }), when: views.gate.ready };
        return [init, copy];
      },
    });
    return Run();
  }
  await expect(Spec.build(model(false))).rejects.toMatchObject({ _tag: 'InvalidModel', path: 'actions.Go.when' });
  const jar = process.env.TLA2TOOLS_JAR;
  if (!jar) {
    return;
  }
  const checker = Tlc.make({ java: process.env.TLC_JAVA ?? 'java', jar });
  const report = await Spec.check(model(true), { checker });
  expect(report._tag).toBe('Deadlock');
});

it('does not inherit a view named valueOf when the expose callback is absent', async () => {
  const enabled: boolean = Boolean(0);
  const gate = Spec.fragment({
    ...base,
    ...(enabled && { expose: ({ ready }: { ready: Spec.State<boolean> }) => ({ valueOf: Spec.read(ready) }) }),
  });
  const Model = Spec.define('NoView', {
    ...base,
    parts: () => ({ gate }),
    rules: (state, _, views) => {
      expect(views.gate.valueOf).toBeUndefined();
      return base.rules(state);
    },
  });
  await Spec.build(Model());
});
