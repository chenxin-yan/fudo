import { Expr, Schema, Spec } from 'fudokit';
import { Tlc } from 'fudokit/checker/tlc';
import { describe, expect, expectTypeOf, it } from 'vite-plus/test';

import { Gate } from './authoring.ts';

function inheritsUpdate(value: unknown, template: Spec.Update): value is Spec.Update {
  return typeof value === 'object' && value !== null && Reflect.getPrototypeOf(value) === template;
}

const jar = process.env.TLA2TOOLS_JAR;
describe.skipIf(!jar)('exposed fragment operations', () => {
  const checker = Tlc.make({ java: process.env.TLC_JAVA ?? 'java', jar: jar ?? '' });

  it.each(['copied', 'frozen'] as const)('keeps the guard attached to a %s update', async mode => {
    const Job = Spec.fragment({
      state: { ready: Schema.boolean() },
      rules: ({ ready }) => [Spec.init(Expr.eq(ready, false))],
      expose: ({ ready }) => ({
        finish() {
          const write = { ...Spec.set(ready, false), when: Spec.read(ready) };
          return mode === 'frozen' ? Object.freeze(write) : write;
        },
      }),
    });
    const Model = Spec.define('Workflow', {
      state: {},
      parts: () => ({ job: Job }),
      rules: (_, __, { job }) => {
        const done = job.finish();
        expectTypeOf(done.when).toEqualTypeOf<Spec.Read<boolean>>();
        return [Spec.action('Finish', { when: done.when, updates: [done] })];
      },
    });
    await expect(Spec.check(Model(), { checker })).resolves.toMatchObject({ _tag: 'Deadlock' });
  });

  it('preserves guards on an operation and on a class-backed result', async () => {
    class Guarded {
      readonly #ready: Spec.Read<boolean>;
      constructor(ready: Spec.Read<boolean>) {
        this.#ready = ready;
      }
      get when() {
        return this.#ready;
      }
    }
    const Job = Spec.fragment({
      state: { ready: Schema.boolean() },
      rules: ({ ready }) => [Spec.init(Expr.eq(ready, false))],
      expose: ({ ready }) => ({
        reset: Object.assign(() => Spec.set(ready, false), { when: Spec.read(ready) }),
        finish: () => Object.freeze(Object.assign(new Guarded(Spec.read(ready)), Spec.set(ready, false))),
      }),
    });
    const Model = Spec.define('Workflow', {
      input: Schema.literals('operation', 'result'),
      state: {},
      parts: () => ({ job: Job }),
      rules: (_, mode, { job }) => {
        if (mode === 'operation') {
          return [Spec.action('Reset', { when: job.reset.when, updates: [job.reset()] })];
        }
        const done = job.finish();
        return [Spec.action('Finish', { when: done.when, updates: [done] })];
      },
    });
    for (const mode of ['operation', 'result'] as const) {
      await expect(Spec.check(Model(mode), { checker })).resolves.toMatchObject({ _tag: 'Deadlock' });
    }
  });

  it('invokes the declared function even when it owns a call or apply property', async () => {
    const Child = Spec.fragment({
      state: { ready: Schema.boolean() },
      rules: ({ ready }) => [Spec.init(Expr.eq(ready, false)), Spec.invariant('Ready', ready)],
      expose: ({ ready }) => ({
        reset: Object.assign(() => Spec.set(ready, false), {
          apply: () => {
            throw new Error('not the operation');
          },
        }),
      }),
    });
    const Model = Spec.define('Workflow', {
      state: { active: Schema.boolean() },
      parts: Object.assign(() => ({ job: Child }), { call: () => ({}) }),
      rules: ({ active }, _, parts) => [
        Spec.init(Expr.eq(active, true)),
        Spec.action('Stay', { updates: [Spec.set(active, true)] }),
        ...(parts.job ? [Spec.action('Reset', { updates: [parts.job.reset()] })] : []),
      ],
    });
    await expect(Spec.check(Model(), { checker })).resolves.toMatchObject({ _tag: 'Violation', property: 'job.Ready' });
  });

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
      rules: (_, __, { gate }) => {
        const update = gate.close();
        return [Spec.action('Close', { when: update.when, updates: [update] })];
      },
    });
    await expect(Spec.check(M(), { checker })).resolves.toMatchObject({ _tag: 'Deadlock' });
  });

  it('owns the assignment even when a frozen update inherits it', async () => {
    let template: Spec.Update;
    let replacement: Spec.Update;
    const Part = Spec.fragment({
      state: { on: Schema.boolean() },
      rules: ({ on }) => [Spec.init(Expr.eq(on, false)), Spec.invariant('Off', Expr.not(on))],
      expose: ({ on }) => ({
        enable(): Spec.Update {
          template = { ...Spec.set(on, true) };
          replacement = Spec.set(on, false);
          const wrapper: unknown = Object.create(template);
          if (!inheritsUpdate(wrapper, template)) {
            throw new Error('Missing inherited update');
          }
          return Object.freeze(wrapper);
        },
      }),
    });
    const Model = Spec.define('Switch', {
      state: {},
      parts: () => ({ part: Part }),
      rules: (_, __, { part }) => [Spec.action('Enable', { updates: [part.enable()] })],
    });
    const snapshot = await Spec.build(Model());
    Object.assign(template!, replacement!);
    await expect(Spec.check(snapshot, { checker })).resolves.toMatchObject({ _tag: 'Violation', property: 'part.Off' });
  });
});
