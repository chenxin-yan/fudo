import { expect, expectTypeOf, it } from 'vite-plus/test';

import { checkWrite, InvalidModel } from '../../src/model/domain.ts';
import { boolean, decode, InputError, integer, literals, natural, shape, struct } from '../../src/Schema.ts';
import type { Domain, In, Out, Validator } from '../../src/Schema.ts';

it('decodes a nested Standard Schema once and preserves encoded and decoded types', async () => {
  let calls = 0;
  const length: Validator<string, number> = {
    '~standard': {
      version: 1,
      vendor: 'example',
      validate(value) {
        calls++;
        return Promise.resolve(
          typeof value === 'string' ? { value: value.length } : { issues: [{ message: 'Expected text' }] },
        );
      },
    },
  };
  const fields = { name: length };
  const input = struct({ user: struct(fields), role: literals('owner', 'guest') });
  fields.name = { '~standard': { ...length['~standard'], validate: () => ({ value: 0 }) } };
  expectTypeOf<In<typeof input>>().toEqualTypeOf<{
    readonly user: { name: string };
    readonly role: 'owner' | 'guest';
  }>();
  expectTypeOf<Out<typeof input>>().toEqualTypeOf<{
    readonly user: { name: number };
    readonly role: 'owner' | 'guest';
  }>();
  await expect(decode(input, { user: { name: 'Alice' }, role: 'owner' })).resolves.toEqual({
    value: { user: { name: 5 }, role: 'owner' },
  });
  expect(calls).toBe(1);
});

it('preserves vendor paths and distinguishes a rejected decoder from invalid data', async () => {
  const failure = new Error('Unavailable');
  const input = struct({
    data: struct({
      rows: {
        '~standard': {
          version: 1,
          vendor: 'example',
          validate: value =>
            value === null ? Promise.reject(failure) : { issues: [{ message: 'Bad row', path: [{ key: 2 }, 'id'] }] },
        },
      },
    }),
  });
  await expect(decode(input, { data: { rows: [] } })).rejects.toMatchObject({
    _tag: 'InputError',
    message: 'input.data.rows.2.id: Bad row',
    issues: [{ path: ['data', 'rows', { key: 2 }, 'id'] }],
  });
  await expect(decode(input, { data: { rows: null } })).rejects.toMatchObject({
    _tag: 'InputError',
    message: 'input.data.rows: Decoder failed',
    cause: failure,
  });
});

it('invokes an input getter with its receiver even if it shadows call', async () => {
  const data = {};
  const get = Object.assign(
    function (this: unknown) {
      expect(this).toBe(data);
      return false;
    },
    { call: () => true },
  );
  Object.defineProperty(data, 'flag', { get });
  const input = struct({ flag: boolean() });
  expect((await decode(input, data)).value.flag).toBe(false);
});

it('keeps the field path when reading an input property fails', async () => {
  const failure = new Error('bad property');
  const input = struct({ count: natural() });
  await expect(
    decode(input, {
      get count() {
        throw failure;
      },
    }),
  ).rejects.toMatchObject({
    _tag: 'InputError',
    issues: [{ path: ['count'] }],
    cause: failure,
  });
});

it('requires exact own fields and treats prototype names as data', async () => {
  expect(() => struct({ __proto__: boolean() })).toThrow(/plain schema record/u);
  const input = struct({ ['__proto__']: boolean() });
  const data = { ['__proto__']: false };
  const { value } = await decode(input, data);
  expect(Object.getPrototypeOf(value)).toBeNull();
  expect({ ...value }).toStrictEqual(data);
  await expect(decode(input, {})).rejects.toThrow('input.__proto__: Missing field');
  await expect(decode(input, { ...data, extra: 0 })).rejects.toThrow('input.extra: Unexpected field');
  await expect(decode(input, [])).rejects.toThrow('Expected an object');
});

it('does not let a copied domain or concrete validator authorize symbolic state', () => {
  const validator: Validator<boolean> = boolean();
  const copy = { ...validator };
  expectTypeOf(copy).not.toExtend<Domain>();
  for (const schema of [copy, struct({ on: boolean() })]) {
    expect(() => shape(schema, 'states.on')).toThrow(InvalidModel);
  }
});

it('rejects invalid bounds and nonintegral literals before constructing a domain', () => {
  expect(() => integer({ min: 1, max: 0 })).toThrow(RangeError);
  expect(() => integer({ min: Number.NaN })).toThrow(RangeError);
  expect(() => literals(0.5)).toThrow(TypeError);
  expectTypeOf<[]>().not.toExtend<Parameters<typeof literals>>();
  expectTypeOf<[true, 1]>().not.toExtend<Parameters<typeof literals>>();
});

it('validates concrete scalars without coercion and limits symbolic constants to signed 32-bit integers', async () => {
  const input = struct({ enabled: boolean(), count: natural(), level: literals(1, 3) });
  const data = { enabled: true, count: Number.MAX_SAFE_INTEGER, level: 3 };
  await expect(decode(input, data)).resolves.toEqual({ value: data });
  for (const invalid of [{ enabled: 1 }, { count: -1 }, { count: 0.5 }, { count: 2 ** 53 }, { level: 2 }]) {
    await expect(decode(input, { ...data, ...invalid })).rejects.toThrow(InputError);
  }
  const path = 'states.count';
  expect(() => shape(literals(data.count), path)).toThrow('states.count: Expected a signed 32-bit integer');
  const domain = shape(natural(), path);
  expect(checkWrite({ _tag: 'State', name: 'count', domain }, data.count, 'write')).toMatchObject({
    path: 'write',
    message: expect.stringContaining('signed 32-bit'),
  });
});
