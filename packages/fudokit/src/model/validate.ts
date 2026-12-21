import { InvalidModel, literalError } from './domain.ts';
import { isObject } from './nodes.ts';
import type { Expression, StateNode, Term } from './nodes.ts';

export function invalid(path: string, message: string): never {
  throw new InvalidModel({ path, message });
}

// Object.entries alone would silently omit a fragment or constraint with a symbol key.
export function entriesOf<T>(record: Readonly<Record<string, T>>, path: string) {
  // A literal __proto__ key changes the prototype instead of defining a field.
  const prototype: unknown = Object.getPrototypeOf(record);
  if (prototype !== null && prototype !== Object.prototype) {
    invalid(path, 'Expected a plain record of declarations');
  }
  for (const key of Reflect.ownKeys(record)) {
    if (typeof key !== 'string' || !Object.prototype.propertyIsEnumerable.call(record, key)) {
      invalid(path, 'Expected enumerable string keys, not symbols or hidden properties');
    }
  }
  return Object.entries(record);
}

// Capture once, with the original receiver. A user-defined bind could silently
// substitute another declaration instead of binding the supplied callback.
export function bindCallback<Args extends Array<unknown>, Result>(
  fn: (...args: Args) => Result,
  receiver: unknown,
  path: string,
): (...args: Args) => Result {
  if (typeof fn !== 'function' || Object.hasOwn(fn, 'bind') || fn.bind !== Function.prototype.bind) {
    invalid(path, 'Expected a callback with the standard bind method');
  }
  // Do not read a potentially stateful getter twice.
  const standard: { bind(this: typeof fn, target: unknown): typeof fn } = Function.prototype;
  return standard.bind.call(fn, receiver);
}

export function segment(name: string, path: string) {
  if (typeof name !== 'string' || !name.trim() || /[.[\]]/u.test(name)) {
    invalid(path, 'Expected a nonempty name without path delimiters (., [ or ])');
  }
  return name;
}

export function validateTerm(states: ReadonlyMap<string, StateNode>, root: Term, rootPath: string, prefix: string) {
  const pending = [{ expr: root, path: rootPath }];
  const seen = new Set<Expression>();
  // Push right before left so a shared invalid reference reports its first use.
  while (pending.length) {
    const item = pending.pop();
    if (!item) {
      break;
    }
    const { expr, path } = item;
    if (!isObject(expr)) {
      if (typeof expr !== 'boolean' && typeof expr !== 'number' && typeof expr !== 'string') {
        invalid(path, 'Expected a symbolic expression or scalar');
      }
      const error = literalError(expr, path);
      if (error) {
        throw error;
      }
      continue;
    }
    if (seen.has(expr)) {
      continue;
    }
    seen.add(expr);
    switch (expr._tag) {
      case 'State':
        if (states.get(expr.name) !== expr) {
          invalid(path, `State "${expr.name}" belongs to a different build`);
        }
        if (!expr.name.startsWith(prefix)) {
          invalid(path, `State "${expr.name}" belongs to another fragment`);
        }
        break;
      case 'Not':
        pending.push({ expr: expr.operand, path: path + '.operand' });
        break;
      case 'InSet':
        if (expr.set._tag === 'Range') {
          pending.push({ expr: expr.set.to, path: path + '.to' }, { expr: expr.set.from, path: path + '.from' });
        } else {
          for (const value of expr.set.values) {
            const error = literalError(value, path);
            if (error) {
              throw error;
            }
          }
        }
        pending.push({ expr: expr.operand, path: path + '.operand' });
        break;
      default:
        pending.push({ expr: expr.right, path: path + '.right' }, { expr: expr.left, path: path + '.left' });
    }
  }
}
