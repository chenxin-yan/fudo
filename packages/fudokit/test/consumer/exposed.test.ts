import { Expr, Schema, Spec } from 'fudokit';
import { Tlc } from 'fudokit/checker/tlc';
import { describe, expect, expectTypeOf, it } from 'vite-plus/test';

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
