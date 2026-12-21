import { InputError } from './Schema.ts';

export type Json = null | boolean | number | string | ReadonlyArray<Json> | { readonly [key: string]: Json };
export type Path = ReadonlyArray<string | number>;

export function invalid(path: Path, message: string): never {
  throw new InputError([{ path, message }]);
}

export function checkString(value: string, path: Path) {
  if (/[\p{Surrogate}\p{Noncharacter_Code_Point}]/u.test(value)) {
    invalid(path, 'Expected Unicode text without unpaired surrogates or noncharacters');
  }
  return value;
}

export function checkDepth(path: Path) {
  if (path.length > 128) {
    invalid(path, 'JSON nesting exceeds 128 levels');
  }
}

/** RFC 8785 ordering and escaping, restricted to safe integer numbers. Never invoke getters or toJSON. */
export function canonical(value: unknown): string {
  const active = new Set<object>();
  function encode(item: unknown, path: Path): string {
    checkDepth(path);
    if (typeof item === 'string') {
      return JSON.stringify(checkString(item, path));
    }
    if (item === null || typeof item === 'boolean' || Number.isSafeInteger(item)) {
      return JSON.stringify(item);
    }
    if (typeof item !== 'object' || active.has(item)) {
      invalid(path, 'Expected acyclic JSON with safe integers');
    }
    active.add(item);
    const array = Array.isArray(item);
    const prototype: unknown = Object.getPrototypeOf(item);
    if (array ? prototype !== Array.prototype : prototype !== null && prototype !== Object.prototype) {
      invalid(path, 'Expected a plain JSON object or array');
    }
    const keys = Reflect.ownKeys(item);
    if (!keys.every(key => typeof key === 'string')) {
      invalid(path, 'Expected string keys');
    }
    if (array && keys.length !== item.length + 1) {
      invalid(path, 'Expected a dense array without extra fields');
    }
    const entries: Array<string> = [];
    for (const key of array ? keys : keys.sort()) {
      if (array && key === 'length') {
        continue;
      }
      const at = [...path, array ? entries.length : String(key)];
      const field: TypedPropertyDescriptor<unknown> | undefined = Object.getOwnPropertyDescriptor(item, key);
      if (!field?.enumerable || !('value' in field) || (array && key !== String(entries.length))) {
        invalid(at, 'Expected an enumerable JSON data field');
      }
      const encoded = encode(field.value, at);
      entries.push(array ? encoded : `${JSON.stringify(checkString(key, at))}:${encoded}`);
    }
    active.delete(item);
    return array ? `[${entries.join(',')}]` : `{${entries.join(',')}}`;
  }
  try {
    return encode(value, []);
  } catch (error) {
    if (error instanceof InputError) {
      throw error;
    }
    return invalid([], 'Cannot read JSON data');
  }
}
