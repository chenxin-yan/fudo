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

/** Snapshot data before validation can mutate it. Preserve shared subtrees until serialization. */
export function captureJson(value: unknown): Json {
  const active = new Set<object>();
  const copies = new Map<object, Json>();
  function copy(item: unknown, path: Path): Json {
    checkDepth(path);
    if (typeof item === 'string') {
      return checkString(item, path);
    }
    if (item === null || typeof item === 'boolean' || (typeof item === 'number' && Number.isSafeInteger(item))) {
      return item;
    }
    if (typeof item !== 'object' || active.has(item)) {
      invalid(path, 'Expected acyclic JSON with safe integers');
    }
    const previous = copies.get(item);
    if (previous !== undefined) {
      return previous;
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
    const entries: Array<[string, Json]> = [];
    for (const key of keys) {
      if (array && key === 'length') {
        continue;
      }
      const at = [...path, array ? entries.length : String(key)];
      const field: TypedPropertyDescriptor<unknown> | undefined = Object.getOwnPropertyDescriptor(item, key);
      if (!field?.enumerable || !('value' in field) || (array && key !== String(entries.length))) {
        invalid(at, 'Expected an enumerable JSON data field');
      }
      entries.push([checkString(key, at), copy(field.value, at)]);
    }
    active.delete(item);
    const result = Object.freeze(array ? entries.map(([, child]) => child) : Object.fromEntries(entries));
    copies.set(item, result);
    return result;
  }
  try {
    return copy(value, []);
  } catch (error) {
    if (error instanceof InputError) {
      throw error;
    }
    return invalid([], 'Cannot read JSON data');
  }
}

function encode(item: Json, path: Path): string {
  checkDepth(path);
  if (item === null || typeof item !== 'object') {
    return JSON.stringify(item);
  }
  if (Array.isArray(item)) {
    return '[' + item.map((child: Json, i) => encode(child, [...path, i])).join(',') + ']';
  }
  const fields = Object.entries<Json>(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return '{' + fields.map(([key, child]) => JSON.stringify(key) + ':' + encode(child, [...path, key])).join(',') + '}';
}
/** RFC 8785 ordering and escaping, restricted to safe integer numbers. Never invoke getters or toJSON. */
export function canonical(value: unknown): string {
  return encode(captureJson(value), []);
}
