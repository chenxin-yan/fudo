import { Predicate, Schema } from 'effect';
import type { SchemaAST } from 'effect';

import type { Bound, Domain, Scalar, StateNode, Term } from './model.ts';

export class InvalidModel extends Schema.TaggedError<InvalidModel>()('InvalidModel', {
  path: Schema.String,
  message: Schema.String,
}) {}

const integer = Schema.is(Schema.Int.check(Schema.isBetween({ minimum: -2_147_483_648, maximum: 2_147_483_647 })));
const scalar = Schema.is(Schema.Union([Schema.Boolean, Schema.String, Schema.Int]));

export function literalError(value: Scalar, path: string): InvalidModel | undefined {
  if (typeof value === 'number' && !integer(value)) {
    return new InvalidModel({ path, message: `Expected a signed 32-bit integer, got ${String(value)}` });
  }
}

const between = Schema.is(
  Schema.Struct({
    minimum: Schema.Number,
    maximum: Schema.Number,
    exclusiveMinimum: Schema.optional(Schema.Boolean),
    exclusiveMaximum: Schema.optional(Schema.Boolean),
  }),
);

function boundsFor(id: string, data: unknown): ReadonlyArray<Bound> | undefined {
  if (!Predicate.isObject(data)) {
    return;
  }
  switch (id) {
    case 'effect/schema/isGreaterThan':
      if (Predicate.isNumber(data.exclusiveMinimum)) {
        return [{ op: '>', value: data.exclusiveMinimum }];
      }
      break;
    case 'effect/schema/isGreaterThanOrEqualTo':
      if (Predicate.isNumber(data.minimum)) {
        return [{ op: '>=', value: data.minimum }];
      }
      break;
    case 'effect/schema/isLessThan':
      if (Predicate.isNumber(data.exclusiveMaximum)) {
        return [{ op: '<', value: data.exclusiveMaximum }];
      }
      break;
    case 'effect/schema/isLessThanOrEqualTo':
      if (Predicate.isNumber(data.maximum)) {
        return [{ op: '<=', value: data.maximum }];
      }
      break;
    case 'effect/schema/isBetween':
      if (between(data)) {
        return [
          { op: data.exclusiveMinimum ? '>' : '>=', value: data.minimum },
          { op: data.exclusiveMaximum ? '<' : '<=', value: data.maximum },
        ];
      }
  }
}

function* filters(checks: ReadonlyArray<SchemaAST.Check<number>>): Generator<SchemaAST.Filter<number>> {
  for (const check of checks) {
    if (check._tag === 'FilterGroup') {
      yield* filters(check.checks);
    } else {
      yield check;
    }
  }
}

export function domainOf(schema: Schema.Top, path: string): Domain | InvalidModel {
  const { ast } = schema;
  const unsupported = (what: string) => new InvalidModel({ path, message: `Unsupported state schema: ${what}` });
  if (ast.encoding) {
    return unsupported('transformation');
  }
  if (ast._tag === 'Number') {
    const bounds: Array<Bound> = [];
    let integral = false;
    for (const check of filters(ast.checks ?? [])) {
      const rep = check.annotations?.representation;
      if (!rep) {
        return unsupported('opaque check');
      }
      if (rep.id === 'effect/schema/isInt') {
        integral = true;
        continue;
      }
      const next = boundsFor(rep.id, rep.payload);
      if (!next) {
        return unsupported(rep.id);
      }
      for (const bound of next) {
        const error = literalError(bound.value, path);
        if (error) {
          return error;
        }
        bounds.push(Object.freeze(bound));
      }
    }
    if (!integral) {
      return unsupported('use Schema.Int or Schema.Natural for numbers');
    }
    return Object.freeze({ _tag: 'Integer', bounds: Object.freeze(bounds) });
  }
  if (ast.checks) {
    return unsupported('unrecognized check');
  }
  if (ast._tag === 'Boolean') {
    return Object.freeze({ _tag: 'Boolean' });
  }
  if (ast._tag !== 'Union' && ast._tag !== 'Literal') {
    return unsupported(ast._tag);
  }
  const values: Array<Scalar> = [];
  for (const item of ast._tag === 'Literal' ? [ast] : ast.types) {
    if (item._tag !== 'Literal' || item.checks || item.encoding || !scalar(item.literal)) {
      return unsupported('expected scalar literals');
    }
    if (values.length && typeof item.literal !== typeof values[0]) {
      return unsupported('mixed literal types');
    }
    const error = literalError(item.literal, path);
    if (error) {
      return error;
    }
    values.push(item.literal);
  }
  if (ast._tag === 'Union' && ast.options?.mode === 'oneOf' && new Set(values).size !== values.length) {
    return unsupported('overlapping oneOf literals');
  }
  return Object.freeze({ _tag: 'Literals', values: Object.freeze(values) });
}

export function checkWrite(target: StateNode, value: Term, path: string): InvalidModel | undefined {
  if (Predicate.isObjectKeyword(value)) {
    return;
  }
  const { domain } = target;
  const valid =
    domain._tag === 'Boolean'
      ? typeof value === 'boolean'
      : domain._tag === 'Literals'
        ? domain.values.includes(value)
        : integer(value) &&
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
          });
  if (!valid) {
    return new InvalidModel({
      path,
      message: `Literal ${JSON.stringify(value)} is outside the schema for "${target.name}"`,
    });
  }
}
