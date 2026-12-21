import { isObject } from './nodes.ts';
import type { Domain, StateNode, Term } from './nodes.ts';

export class InvalidModel extends Error {
  readonly _tag = 'InvalidModel';
  readonly path: string;

  constructor({ path, message }: { path: string; message: string }) {
    super(`${path}: ${message}`);
    this.name = this._tag;
    this.path = path;
  }
}

// The checker's representation limits symbolic constants, not concrete inputs.
export function literalError(value: unknown, path: string): InvalidModel | undefined {
  if (typeof value === 'number') {
    if (!Number.isInteger(value) || value < -2_147_483_648 || value > 2_147_483_647) {
      return new InvalidModel({ path, message: `Expected a signed 32-bit integer, got ${String(value)}` });
    }
  } else if (typeof value !== 'boolean' && typeof value !== 'string') {
    return new InvalidModel({ path, message: 'Expected a scalar literal' });
  }
}

export function accepts(domain: Domain, value: unknown): boolean {
  switch (domain._tag) {
    case 'Boolean':
      return typeof value === 'boolean';
    case 'Literals':
      return domain.values.some(item => value === item);
    case 'Integer':
      return (
        typeof value === 'number' &&
        Number.isSafeInteger(value) &&
        domain.bounds.every(bound => {
          switch (bound.op) {
            case '<':
              return value < bound.value;
            case '<=':
              return value <= bound.value;
            case '>':
              return value > bound.value;
            default:
              return value >= bound.value;
          }
        })
      );
  }
}

export function checkWrite(target: StateNode, value: Term, path: string): InvalidModel | undefined {
  if (isObject(value)) {
    return;
  }
  const error = literalError(value, path);
  if (error) {
    return error;
  }
  if (!accepts(target.domain, value)) {
    return new InvalidModel({
      path,
      message: `Literal ${JSON.stringify(value)} is outside the schema for "${target.name}"`,
    });
  }
}
