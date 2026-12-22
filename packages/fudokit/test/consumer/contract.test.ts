import { Expr, Schema, Spec } from 'fudokit';
import type { Checker } from 'fudokit';
import { createTlcChecker } from 'fudokit/checker/tlc';
import type { TlcOptions } from 'fudokit/checker/tlc';
import { expect, expectTypeOf, it } from 'vite-plus/test';

import { Flag } from './authoring.ts';

it('accepts the encoded input and builds once per explicit snapshot, without a checker', async () => {
  let validations = 0;
  let declarations = 0;
  const limit: Schema.Validator<string, number> = {
    '~standard': {
      version: 1,
      vendor: 'test',
      validate: async value => {
        validations++;
        return typeof value === 'string' && /^\d+$/u.test(value)
          ? { value: Number(value) }
          : { issues: [{ message: 'Expected decimal digits' }] };
      },
    },
  };
  const Counter = Spec.define('Counter', {
    input: Schema.struct({ limit }),
    state: { count: Schema.natural() },
    rules: ({ count }, input) => {
      declarations++;
      expectTypeOf(input.limit).toEqualTypeOf<number>();
      return [Spec.init(Expr.eq(count, input.limit))];
    },
  });
  expectTypeOf(Counter).parameter(0).toEqualTypeOf<{ readonly limit: string }>();
  expectTypeOf(Counter.name).toEqualTypeOf<'Counter'>();
  expect(Counter.name).toBe('Counter');
  const instance = Counter({ limit: '10' });
  expect(validations).toBe(0);
  expect(declarations).toBe(0);
  const model = await Spec.build(instance);
  expectTypeOf(model.name).toEqualTypeOf<'Counter'>();
  expect(await Spec.build(model)).toBe(model);
  expect(validations).toBe(1);
  expect(declarations).toBe(1);
  expect(await Spec.build(instance)).not.toBe(model);
  expect(validations).toBe(2);
  await expect(Spec.build(Counter({ limit: 'no' }))).rejects.toMatchObject({
    _tag: 'InputError',
    issues: [{ path: ['limit'] }],
  });
  expect(declarations).toBe(2);
});

it('rejects unexpected arguments, including explicit undefined, before running a zero-input model', async () => {
  expectTypeOf(Flag).parameters.toEqualTypeOf<[]>();
  expect(Flag.inputSchema).toBeUndefined();
  const invoke: (...args: Array<unknown>) => ReturnType<typeof Flag> = Flag;
  for (const input of [undefined, { limit: 1 }]) {
    await expect(Spec.build(invoke(input))).rejects.toMatchObject({ _tag: 'InvalidModel', path: 'input' });
  }
  const name: string = 'Runtime';
  const Runtime = Spec.define(name, {
    state: { on: Schema.boolean() },
    rules: ({ on }) => [Spec.init(Expr.eq(on, true))],
  });
  expectTypeOf(Runtime.name).toEqualTypeOf<string>();
  expectTypeOf((await Spec.build(Runtime())).name).toEqualTypeOf<string>();
});

it('requires an explicit checker and rejects pre-aborted checks before starting Java', async () => {
  expectTypeOf(createTlcChecker).toEqualTypeOf<(options: TlcOptions) => Checker>();
  const checker: Checker = createTlcChecker({ java: 'does-not-exist', jar: 'missing.jar' });
  const controller = new AbortController();
  controller.abort();
  await expect(Spec.check(Flag(), { checker, signal: controller.signal })).rejects.toBe(controller.signal.reason);
  expectTypeOf<{ timeoutMs: number }>().not.toExtend<Parameters<typeof Spec.check>[1]>();
  expectTypeOf<typeof Flag>().not.toExtend<Parameters<typeof Spec.check>[0]>();
  expectTypeOf<ReturnType<typeof Flag>>().not.toHaveProperty('pipe');
});

it('preserves the guarantees of each report variant in the public types', () => {
  type Report = Awaited<ReturnType<typeof Spec.check>>;
  expectTypeOf<Extract<Report, { reason: 'schema' }>['property']>().toEqualTypeOf<'TypeOK'>();
  expectTypeOf<Extract<Report, { reason: 'invariant' }>['property']>().toEqualTypeOf<string>();
  expectTypeOf<Extract<Report, { reason: 'terminal-overlap' }>['property']>().toEqualTypeOf<'terminal'>();
  type Misses = Extract<Report, { _tag: 'Unreachable' }>['targets'];
  expectTypeOf<Misses>().toEqualTypeOf<readonly [string, ...Array<string>]>();
  expectTypeOf<Extract<Report, { reason: 'temporal' }>['property']>().toEqualTypeOf<string>();
});
