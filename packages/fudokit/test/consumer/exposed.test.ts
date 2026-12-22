import { Expr, Schema, Spec } from 'fudokit';
import { createTlcChecker } from 'fudokit/checker/tlc';
import { describe, expect, it } from 'vite-plus/test';

import { Gate } from './authoring.ts';

const jar = process.env.TLA2TOOLS_JAR;
describe.skipIf(!jar)('exposed fragment operations', () => {
  const checker = createTlcChecker({ java: process.env.TLC_JAVA ?? 'java', jar: jar ?? '' });

  it('keeps prototype methods and their receiver when capturing a definition', async () => {
    const Part = Spec.fragment({
      state: { ready: Schema.boolean() },
      rules: ({ ready }) => [Spec.init(Expr.eq(ready, false)), Spec.invariant('Ready', ready)],
    });
    class Definition {
      readonly #part = Part;
      readonly state = { on: Schema.boolean() };
      parts() {
        return { job: this.#part };
      }
      rules({ on }: { on: Spec.State<boolean> }) {
        return [Spec.init(Expr.eq(on, true)), Spec.action('Stay', { updates: [Spec.set(on, on)] })];
      }
    }
    const Model = Spec.define('Methods', new Definition());
    await expect(Spec.check(Model(), { checker })).resolves.toMatchObject({ _tag: 'Violation', property: 'job.Ready' });
  });

  it('captures callbacks before reusing the options object', async () => {
    const options = {
      state: { ready: Schema.boolean() },
      rules: ({ ready }: { ready: Spec.State<boolean> }): ReadonlyArray<Spec.Rule> => [
        Spec.init(Expr.eq(ready, false)),
        Spec.invariant('Ready', ready),
        Spec.action('Stay', { updates: [Spec.set(ready, ready)] }),
      ],
    };
    const First = Spec.define('First', options);
    const part = Spec.fragment(options);
    const original = options.rules;
    options.rules = state => original(state).filter(rule => rule.kind !== 'invariant');
    const Second = Spec.define('Second', options);
    const Mounted = Spec.define('Mounted', { state: {}, parts: () => ({ part }), rules: () => [] });
    await expect(Spec.check(First(), { checker })).resolves.toMatchObject({ _tag: 'Violation', property: 'Ready' });
    await expect(Spec.check(Mounted(), { checker })).resolves.toMatchObject({
      _tag: 'Violation',
      property: 'part.Ready',
    });
    await expect(Spec.check(Second(), { checker })).resolves.toMatchObject({ _tag: 'Passed' });
  });

  it('rejects a shadowed bind method rather than substituting a different set of rules', () => {
    const rules = Object.assign(() => [], { bind: () => () => [] });
    expect(() => Spec.define('Wrong', { state: { ok: Schema.boolean() }, rules })).toThrow(Spec.InvalidModel);
  });

  it('reads a getter-backed operation only once per mount', async () => {
    let reads = 0;
    const Child = Spec.fragment({
      state: { ready: Schema.boolean() },
      rules: ({ ready }) => [Spec.init(Expr.eq(ready, false)), Spec.invariant('Off', Expr.not(ready))],
      expose: ({ ready }) =>
        Object.freeze({
          get enable() {
            const value = ++reads === 1;
            return () => Spec.set(ready, value);
          },
        }),
    });
    const Root = Spec.define('Root', {
      state: {},
      parts: () => ({ job: Child }),
      rules: (_, __, { job }) => [Spec.action('Enable', { updates: [job.enable()] })],
    });
    await expect(Spec.check(Root(), { checker })).resolves.toMatchObject({ _tag: 'Violation', property: 'job.Off' });
    expect(reads).toBe(1);
  });

  it('captures a copied predicate before it is reused', async () => {
    const Model = Spec.define('Model', {
      state: { ready: Schema.boolean() },
      rules: ({ ready }) => {
        const p = { ...Expr.eq(ready, true) };
        const invariant = Spec.invariant('Ready', p);
        Object.assign(p, Expr.eq(ready, false));
        return [Spec.init(p), Spec.action('Stay', { updates: [Spec.set(ready, ready)] }), invariant];
      },
    });
    await expect(Spec.check(Model(), { checker })).resolves.toMatchObject({ _tag: 'Violation', property: 'Ready' });
  });

  it('checks a guarded update from an exported fragment', async () => {
    const M = Spec.define('Gate', {
      state: {},
      parts: () => ({ gate: Gate }),
      rules: (_, __, { gate }) => [Spec.action('Close', { when: gate.ready, updates: [gate.close()] })],
    });
    await expect(Spec.check(M(), { checker })).resolves.toMatchObject({ _tag: 'Deadlock' });
  });
});
