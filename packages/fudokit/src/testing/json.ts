import { isUint8Array } from 'node:util/types';

import { canonical, checkDepth, checkString, invalid } from '../canonical.ts';
import type { Json, Path } from '../canonical.ts';

function utf8(data: Uint8Array) {
  try {
    // Preserve a BOM so the grammar rejects it, just as for string input.
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data);
  } catch {
    return invalid([], 'Expected valid UTF-8');
  }
}

/** Read keys before object conversion and numbers before rounding. JSON.parse owns string escapes. */
export function parse(data: string | Uint8Array): Json {
  const text = typeof data === 'string' ? data : utf8(data);
  let offset = 0;
  const space = /[ \r\t\n]*/uy;
  const literal = /true|false|null|-?(?:0|[1-9]\d*)/uy;
  const quoted = /"(?:[^"\\]|\\.)*"/suy;

  function take(pattern: RegExp) {
    pattern.lastIndex = offset;
    const token = pattern.exec(text)?.[0];
    offset += token?.length ?? 0;
    return token;
  }

  function consume(char: string) {
    take(space);
    if (text[offset] !== char) {
      return false;
    }
    offset++;
    return true;
  }

  function string(path: Path) {
    take(space);
    const token = take(quoted);
    if (token !== undefined) {
      // An escaped low surrogate must not repair a lone raw high surrogate in string input.
      checkString(token, path);
      let value: unknown;
      try {
        value = JSON.parse(token);
      } catch {
        invalid(path, 'Invalid JSON string');
      }
      if (typeof value === 'string') {
        return checkString(value, path);
      }
    }
    return invalid(path, 'Expected a JSON string');
  }

  function read(path: Path): Json {
    checkDepth(path);
    if (consume('{')) {
      const fields = new Map<string, Json>();
      if (!consume('}')) {
        do {
          const key = string(path);
          const at = [...path, key];
          if (fields.has(key)) {
            invalid(at, 'Duplicate key');
          }
          if (!consume(':')) {
            invalid(at, 'Expected a colon');
          }
          fields.set(key, read(at));
        } while (consume(','));
        if (!consume('}')) {
          invalid(path, 'Expected end of object');
        }
      }
      return Object.fromEntries(fields);
    }
    if (consume('[')) {
      const values: Array<Json> = [];
      if (!consume(']')) {
        do {
          values.push(read([...path, values.length]));
        } while (consume(','));
        if (!consume(']')) {
          invalid(path, 'Expected end of array');
        }
      }
      return values;
    }
    if (text[offset] === '"') {
      return string(path);
    }
    const token = take(literal);
    if (!token || /[.\deE]/u.test(text[offset] ?? '')) {
      invalid(path, 'Expected a JSON value with integer numbers');
    }
    if (token === 'true' || token === 'false' || token === 'null') {
      return token === 'null' ? null : token === 'true';
    }
    const value = Number(token);
    if (!Number.isSafeInteger(value)) {
      invalid(path, 'Expected a safe integer');
    }
    return value === 0 ? 0 : value;
  }

  const result = read([]);
  take(space);
  if (offset !== text.length) {
    invalid([], 'Unexpected trailing data');
  }
  return result;
}

/** Detach object inputs before the first await. Never round-trip a decoded object. */
export function document(data: unknown): Json {
  return parse(typeof data === 'string' || isUint8Array(data) ? data : canonical(data));
}

export function array(value: Json | undefined): value is ReadonlyArray<Json> {
  return Array.isArray(value);
}

export function record(value: Json | undefined, path: Path, keys: ReadonlyArray<string>): Record<string, Json> {
  if (!value || typeof value !== 'object' || array(value)) {
    invalid(path, 'Expected an object');
  }
  for (const key of keys) {
    if (!Object.hasOwn(value, key)) {
      invalid([...path, key], 'Missing field');
    }
  }
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) {
      invalid([...path, key], 'Unexpected field');
    }
  }
  return value;
}
