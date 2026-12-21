import { accepts, InvalidModel, literalError } from './model/domain.ts';
import { isObject } from './model/nodes.ts';
import type { Bound, Domain as Shape, Scalar } from './model/nodes.ts';

// Structural Standard Schema v1 protocol. Only the validator owns the conversion.
export interface Validator<I = unknown, O = I> {
  readonly '~standard': {
    readonly version: 1;
    readonly vendor: string;
    readonly types?: { readonly input: I; readonly output: O } | undefined;
    readonly validate: (value: unknown) => Result<O> | Promise<Result<O>>;
  };
}

export interface Issue {
  readonly message: string;
  readonly path?: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }> | undefined;
}

type Result<A> = { readonly value: A; readonly issues?: undefined } | { readonly issues: ReadonlyArray<Issue> };
export type In<S extends Validator> = NonNullable<S['~standard']['types']>['input'];
export type Out<S extends Validator> = NonNullable<S['~standard']['types']>['output'];

// A copied or transformed validator must not inherit the authority to describe symbolic state.
class ScalarDomain<T extends Scalar> implements Validator<T> {
  readonly #shape: Shape;
  readonly '~standard': Validator<T>['~standard'];

  constructor(spec: Shape, expected: string) {
    this.#shape = Object.freeze(spec);
    this['~standard'] = Object.freeze({
      version: 1,
      vendor: 'fudokit',
      validate: (value: unknown): Result<T> => {
        return this.#accepts(value) ? { value } : { issues: [{ message: `Expected ${expected}` }] };
      },
    });
    Object.freeze(this);
  }

  #accepts(value: unknown): value is T {
    return accepts(this.#shape, value);
  }

  static shape(this: void, domain: unknown, path: string): Shape {
    if (!isObject(domain) || !(#shape in domain)) {
      throw new InvalidModel({ path, message: 'Expected a symbolic domain, not an input validator' });
    }
    const spec = domain.#shape;
    const values =
      spec._tag === 'Literals' ? spec.values : spec._tag === 'Integer' ? spec.bounds.map(b => b.value) : [];
    for (const value of values) {
      const error = literalError(value, path);
      if (error) {
        throw error;
      }
    }
    return spec;
  }
}

export type Domain<T extends Scalar = Scalar> = ScalarDomain<T>;
export const shape = ScalarDomain.shape;

export function boolean(): Domain<boolean> {
  return new ScalarDomain({ _tag: 'Boolean' }, 'a boolean');
}

export function integer({ min, max }: { readonly min?: number; readonly max?: number } = {}): Domain<number> {
  const bounds: Array<Bound> = [];
  if (min !== undefined) {
    bounds.push(Object.freeze({ op: '>=', value: min }));
  }
  if (max !== undefined) {
    bounds.push(Object.freeze({ op: '<=', value: max }));
  }
  if (
    bounds.some(bound => !Number.isSafeInteger(bound.value)) ||
    (min !== undefined && max !== undefined && min > max)
  ) {
    throw new RangeError('Expected ordered safe integer bounds');
  }
  const expected = ['a safe integer', ...bounds.map(bound => `${bound.op} ${bound.value}`)].join(' ');
  return new ScalarDomain({ _tag: 'Integer', bounds: Object.freeze(bounds) }, expected);
}

export function natural(): Domain<number> {
  return integer({ min: 0 });
}

type NonEmpty<A> = readonly [A, ...Array<A>];
export function literals<const V extends NonEmpty<boolean> | NonEmpty<number> | NonEmpty<string>>(
  ...values: V
): Domain<V[number]> {
  const kind = typeof values[0];
  if (
    (kind !== 'boolean' && kind !== 'string' && kind !== 'number') ||
    values.some(value => typeof value !== kind || (kind === 'number' && !Number.isSafeInteger(value)))
  ) {
    throw new TypeError('Expected one or more literals of the same scalar type');
  }
  return new ScalarDomain({ _tag: 'Literals', values: Object.freeze(values) }, `one of ${JSON.stringify(values)}`);
}

export class InputError extends Error {
  readonly _tag = 'InputError';
  readonly issues: ReadonlyArray<Issue>;

  constructor(issues: ReadonlyArray<Issue>, options?: ErrorOptions) {
    const messages = issues.map(issue => {
      const keys = issue.path?.map(segment => String(isObject(segment) ? segment.key : segment)) ?? [];
      return `${['input', ...keys].join('.')}: ${issue.message}`;
    });
    super(messages.join('; '), options);
    this.name = this._tag;
    this.issues = issues;
  }
}

function atField(key: PropertyKey, issues: ReadonlyArray<Issue>): ReadonlyArray<Issue> {
  return issues.map(issue => ({ message: issue.message, path: [key, ...(issue.path ?? [])] }));
}

async function validate<O>(schema: Validator<unknown, O>, value: unknown, key?: PropertyKey): Promise<Result<O>> {
  try {
    const standard = schema['~standard'];
    if (standard.version !== 1 || typeof standard.vendor !== 'string') {
      throw new TypeError('Expected a Standard Schema v1 validator');
    }
    const result = await standard.validate(value);
    if (result.issues) {
      return key === undefined ? result : { issues: atField(key, result.issues) };
    }
    if (!('value' in result)) {
      throw new TypeError('Expected a Standard Schema validation result');
    }
    return result;
  } catch (error) {
    const failure =
      error instanceof InputError ? error : new InputError([{ message: 'Decoder failed' }], { cause: error });
    if (key === undefined) {
      throw failure;
    }
    throw new InputError(atField(key, failure.issues), { cause: failure.cause });
  }
}

// Standard Schema does not cancel a running validator. Stop waiting, remove
// the listener and leave the race attached to any late rejection.
export async function decodeWithSignal<T>(run: () => Promise<T>, signal?: AbortSignal) {
  signal?.throwIfAborted();
  if (!signal) {
    return run();
  }
  const interrupted = Promise.withResolvers<never>();
  const abort = () => interrupted.reject(signal.reason);
  signal.addEventListener('abort', abort, { once: true });
  try {
    return await Promise.race([run(), interrupted.promise]);
  } finally {
    signal.removeEventListener('abort', abort);
  }
}

// Return the envelope: resolving directly to a thenable output would change its type.
export async function decode<O>(schema: Validator<unknown, O>, value: unknown): Promise<{ readonly value: O }> {
  const result = await validate(schema, value);
  if (result.issues) {
    throw new InputError(result.issues);
  }
  return result;
}

// A computed key is not guaranteed to exist, even without noUncheckedIndexedAccess.
export type MissingKey<K extends PropertyKey> = Record<never, never> extends Record<K, 1> ? undefined : never;

// Read an own field exactly once, even if its getter shadows Function.prototype.call.
export function readField(data: unknown, key: PropertyKey): { value: unknown } | undefined {
  try {
    const field: TypedPropertyDescriptor<unknown> | undefined = Object.getOwnPropertyDescriptor(data, key);
    if (!field) {
      return undefined;
    }
    const { get, value } = field;
    return { value: get ? Function.prototype.call.call(get, data) : value };
  } catch (error) {
    throw new InputError([{ path: [key], message: 'Cannot read field' }], { cause: error });
  }
}

// Plain --strict represents a missing branch of a conditional record with an
// optional undefined property. Only present validators supply field types.
type StructFields = Record<PropertyKey, Validator | undefined>;
type FieldInput<T> = T extends Validator ? In<T> : never;
export type FieldOutput<T, K extends PropertyKey> = (T extends Validator ? Out<T> : never) | MissingKey<K>;

export function struct<const F extends StructFields>(
  fields: F & { [K in keyof F]: Validator },
): Validator<{ [K in keyof F]: FieldInput<F[K]> }, { [K in keyof F]: FieldOutput<F[K], K> }>;
export function struct(fields: StructFields): Validator {
  const prototype: unknown = Object.getPrototypeOf(fields);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError('Expected a plain schema record. Use a computed key for __proto__.');
  }
  const entries = Reflect.ownKeys(fields).map(key => {
    const schema = fields[key];
    if (!schema) {
      throw new TypeError(`Expected a validator for ${String(key)}`);
    }
    return [key, schema] as const;
  });
  return Object.freeze({
    '~standard': Object.freeze({
      version: 1,
      vendor: 'fudokit',
      async validate(value: unknown) {
        if (!isObject(value) || Array.isArray(value)) {
          return { issues: [{ message: 'Expected an object' }] };
        }
        const out = {};
        Object.setPrototypeOf(out, null);
        for (const [key, schema] of entries) {
          const field = readField(value, key);
          if (!field) {
            return { issues: [{ path: [key], message: 'Missing field' }] };
          }
          const result = await validate(schema, field.value, key);
          if (result.issues) {
            return result;
          }
          Object.defineProperty(out, key, {
            value: result.value,
            enumerable: true,
            writable: true,
            configurable: true,
          });
        }
        for (const key of Reflect.ownKeys(value)) {
          if (!Object.hasOwn(out, key)) {
            return { issues: [{ path: [key], message: 'Unexpected field' }] };
          }
        }
        return { value: out };
      },
    }),
  });
}
