import { Expr, Schema, Spec } from 'fudokit';
import { Tlc } from 'fudokit/checker/tlc';
import { expect, expectTypeOf, it } from 'vite-plus/test';

import { copiedAction } from './authoring.ts';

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

function guardedAction<G extends Spec.Read<boolean>>(when: G, updates: ReadonlyArray<Spec.Update>) {
  return Spec.action('Generic', { when, updates });
}

function optionalAction<G extends Spec.Read<boolean>>(when: G | undefined, updates: ReadonlyArray<Spec.Update>) {
  return Spec.action('Optional', when ? { when, updates } : { updates });
}

it.each([true, false])('narrows a conditional expose result (enabled: %s)', async enabled => {
  const gate = Spec.fragment({
    ...base,
    expose: ({ ready }) => (enabled ? { ready: Spec.read(ready) } : {}),
  });
  const Model = Spec.define('ConditionalView', {
    state: {},
    parts: () => ({ gate }),
    rules: (_, __, { gate: view }) => {
      expectTypeOf(view.ready).toEqualTypeOf<Spec.Read<boolean> | undefined>();
      expect(Object.hasOwn(view, 'ready')).toBe(enabled);
      return view.ready ? [Spec.invariant('Closed', Expr.not(view.ready))] : [];
    },
  });
  await Spec.build(Model());
});

it('rejects an explicitly undefined view rather than treating it as omitted', async () => {
  const gate = Spec.fragment({ ...base, expose: () => ({ ready: undefined }) });
  const Model = Spec.define('InvalidView', { state: {}, parts: () => ({ gate }), rules: () => [] });
  await expect(Spec.build(Model())).rejects.toMatchObject({ _tag: 'InvalidModel', path: 'gate.ready' });
});

function forward(options: Spec.ActionOptions) {
  return Spec.action('Forwarded', options);
}

it.each([true, false])('accepts typed options and narrow-before-call branches (enabled: %s)', async enabled => {
  const gate = Spec.fragment({ ...base, ...(enabled && { expose }) });
  const Model = Spec.define('Valid', {
    state: base.state,
    parts: () => ({ gate }),
    rules: ({ ready }, _, views) => {
      const updates = [Spec.set(ready, ready)];
      const guard = Spec.read(ready);
      const maybe = views.gate.ready;
      const plain: Spec.ActionOptions = { updates };
      // @ts-expect-error the other branch must not hide a potentially absent guard
      const unsafe = () => Spec.action('Go', enabled ? { updates, when: maybe } : { updates });
      expectTypeOf(unsafe).toBeFunction();
      const guarded: Spec.ActionOptions = { updates, when: guard };
      // @ts-expect-error a misspelled guard must not silently become unconditional
      expect(() => Spec.action('Typo', { updates, whne: guard })).toThrow(Spec.InvalidModel);
      return [
        Spec.init(Expr.eq(ready, false)),
        Spec.action('Plain', plain),
        Spec.action('Guarded', guarded),
        guardedAction(guard, updates),
        optionalAction(maybe, updates),
        Spec.action('Conditional', maybe ? { updates, when: maybe } : { updates }),
        forward(enabled ? guarded : plain),
        copiedAction(updates),
      ];
    },
  });
  await expect(Spec.build(Model())).resolves.toMatchObject({ name: 'Valid' });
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
