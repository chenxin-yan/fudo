export function isObject<T>(value: T): value is T & object {
  return typeof value === 'object' && value !== null;
}

type Step<A, B> = (value: A) => B;
type AnyStep = Step<never, unknown>;
type Chain<A, Steps extends Array<unknown>> = Steps extends [Step<never, infer B>, ...infer Rest]
  ? [Step<A, B>, ...Chain<B, Rest>]
  : Steps;

// Overloads contextually type inline callbacks. In longer chains, each output feeds the next step.
function pipe<A>(this: A): A;
function pipe<A, B>(this: A, ab: Step<A, B>): B;
function pipe<A, B, C>(this: A, ab: Step<A, B>, bc: Step<B, C>): C;
function pipe<A, B, C, D>(this: A, ab: Step<A, B>, bc: Step<B, C>, cd: Step<C, D>): D;
function pipe<A, B, C, D, E>(this: A, ab: Step<A, B>, bc: Step<B, C>, cd: Step<C, D>, de: Step<D, E>): E;
function pipe<A, B, C, D, E, const Tail extends [AnyStep, ...Array<AnyStep>]>(
  this: A,
  ab: Step<A, B>,
  bc: Step<B, C>,
  cd: Step<C, D>,
  de: Step<D, E>,
  ...tail: Tail & Chain<E, Tail>
): Tail extends [...Array<unknown>, Step<never, infer Last>] ? Last : unknown;
function pipe(this: unknown, ...steps: Array<Step<unknown, unknown>>) {
  return steps.reduce((value, step) => step(value), this);
}

type Pipeable = { readonly pipe: typeof pipe };

export const node = Symbol('fudokit/Expr');
declare const result: unique symbol;
declare const accepts: unique symbol;

export type Scalar = boolean | number | string;
export type Operand<A extends Scalar> = A | Expr<A>;

// A literal can be a member of the receiver's domain. Two symbolic operands
// must have the same domain: never silently compare unrelated IDs or widen an enum.
interface Wrapped<A extends Scalar> {
  readonly [result]?: () => A;
  readonly [node]: Term;
}
type Compatible<A, B> = B extends Wrapped<infer C> ? ([A] extends [C] ? B : never) : B;
type Comparable<A extends Scalar, B> = [Expr<A>] extends [B]
  ? unknown
  : [B] extends [Compatible<A, B>]
    ? unknown
    : never;

export type Expr<A extends Scalar> = Pipeable &
  Wrapped<A> &
  (A extends number ? Numeric : unknown) & {
    eq(this: Expr<A>, right: A): Expr<boolean>;
    eq<const B extends Operand<A>>(this: Expr<A>, right: B & Comparable<A, B>): Expr<boolean>;
    neq(this: Expr<A>, right: A): Expr<boolean>;
    neq<const B extends Operand<A>>(this: Expr<A>, right: B & Comparable<A, B>): Expr<boolean>;
    inSet(this: Expr<A>, values: ReadonlyArray<A>): Expr<boolean>;
    inSet(this: Expr<number>, range: Range): Expr<boolean>;
  };

interface Numeric {
  add(this: Expr<number>, right: Operand<number>): Expr<number>;
  sub(this: Expr<number>, right: Operand<number>): Expr<number>;
  mul(this: Expr<number>, right: Operand<number>): Expr<number>;
  lt(this: Expr<number>, right: Operand<number>): Expr<boolean>;
  lte(this: Expr<number>, right: Operand<number>): Expr<boolean>;
  gt(this: Expr<number>, right: Operand<number>): Expr<boolean>;
  gte(this: Expr<number>, right: Operand<number>): Expr<boolean>;
}

// A write target cannot be widened by a fragment that accepts a broader type.
export type State<A extends Scalar, Name extends string = string> = Expr<A> & {
  readonly [accepts]?: (value: A) => void;
  readonly [node]: StateNode & { readonly name: Name; readonly witnessType?: A };
};

export interface Bound {
  readonly op: '<' | '<=' | '>' | '>=';
  readonly value: number;
}

export type Domain =
  | { readonly _tag: 'Boolean' }
  | { readonly _tag: 'Integer'; readonly bounds: ReadonlyArray<Bound> }
  | { readonly _tag: 'Literals'; readonly values: ReadonlyArray<Scalar> };

export interface StateNode {
  readonly _tag: 'State';
  readonly name: string;
  readonly domain: Domain;
}

export interface Range {
  readonly [node]: RangeNode;
}

interface RangeNode {
  readonly _tag: 'Range';
  readonly from: Term;
  readonly to: Term;
}

export type BinaryOp = 'Eq' | 'Add' | 'Sub' | 'Mul' | 'Lt' | 'Lte' | 'Gt' | 'Gte' | 'And' | 'Or' | 'Implies';

export type Term = Scalar | Expression;
export type Expression =
  | StateNode
  | { readonly _tag: 'Not'; readonly operand: Term }
  | {
      readonly _tag: 'InSet';
      readonly operand: Term;
      readonly set: RangeNode | { readonly _tag: 'Values'; readonly values: ReadonlyArray<Scalar> };
    }
  | { readonly _tag: BinaryOp; readonly left: Term; readonly right: Term };

export function term(value: Operand<Scalar>): Term {
  return isObject(value) ? value[node] : value;
}

function binary<A extends Scalar>(op: BinaryOp, left: Expr<Scalar>, right: Operand<Scalar>) {
  return expression<A>({ _tag: op, left: term(left), right: term(right) });
}

// One method implementation for handles, read-only views and calculated values.
// Keep methods on the wrapper so a spread copy retains the methods its type promises.
const operators = /* @__PURE__ */ Object.freeze({
  pipe,
  eq(this: Expr<Scalar>, right: Operand<Scalar>) {
    return binary<boolean>('Eq', this, right);
  },

  neq(this: Expr<Scalar>, right: Operand<Scalar>) {
    return expression<boolean>({ _tag: 'Not', operand: term(binary<boolean>('Eq', this, right)) });
  },

  inSet(this: Expr<Scalar>, set: Range | ReadonlyArray<Scalar>) {
    return expression<boolean>({
      _tag: 'InSet',
      operand: term(this),
      set: node in set ? set[node] : Object.freeze({ _tag: 'Values', values: Object.freeze([...set]) }),
    });
  },
});

const numeric = /* @__PURE__ */ Object.assign({}, operators, {
  add(this: Expr<number>, right: Operand<number>) {
    return binary<number>('Add', this, right);
  },

  sub(this: Expr<number>, right: Operand<number>) {
    return binary<number>('Sub', this, right);
  },

  mul(this: Expr<number>, right: Operand<number>) {
    return binary<number>('Mul', this, right);
  },

  lt(this: Expr<number>, right: Operand<number>) {
    return binary<boolean>('Lt', this, right);
  },

  lte(this: Expr<number>, right: Operand<number>) {
    return binary<boolean>('Lte', this, right);
  },

  gt(this: Expr<number>, right: Operand<number>) {
    return binary<boolean>('Gt', this, right);
  },

  gte(this: Expr<number>, right: Operand<number>) {
    return binary<boolean>('Gte', this, right);
  },
});

// Keep runtime method presence consistent with TypeScript's 'add' in value narrowing.
export function operatorsFor(value: Term) {
  if (!isObject(value)) {
    return typeof value === 'number' ? numeric : operators;
  }
  if (value._tag === 'State') {
    const domain = value.domain;
    return domain._tag === 'Integer' || (domain._tag === 'Literals' && domain.values.every(v => typeof v === 'number'))
      ? numeric
      : operators;
  }
  return value._tag === 'Add' || value._tag === 'Sub' || value._tag === 'Mul' ? numeric : operators;
}

export function expression<A extends Scalar>(value: Term): Expr<A>;
export function expression(value: Term) {
  return Object.freeze({ ...operatorsFor(value), [node]: Object.freeze(value) });
}

export type Predicate = Expression | boolean;

export const assignment = Symbol('fudokit/Update');

export interface Update {
  readonly [assignment]: { readonly target: StateNode; readonly value: Term };
}

export type Fairness = 'weak' | 'strong';
export type Temporal = { readonly name: string; readonly predicate: Predicate } & (
  | { readonly kind: 'eventually' | 'stabilizes' }
  | { readonly kind: 'leadsTo'; readonly when: Predicate }
);

export interface Action {
  readonly fairness?: Fairness;
  readonly name: string;
  readonly when?: Predicate;
  readonly updates: ReadonlyArray<Update>;
}

export interface Invariant {
  readonly name: string;
  readonly predicate: Predicate;
}

export const declarations = Symbol('fudokit/Model');

export interface Model {
  readonly name: string;
  readonly [declarations]: {
    readonly states: ReadonlyArray<StateNode>;
    readonly terminal?: Predicate;
    readonly init: ReadonlyArray<Term>;
    readonly actions: ReadonlyArray<Action>;
    readonly temporal: ReadonlyArray<Temporal>;
    readonly targets: ReadonlyArray<Invariant>;
    readonly invariants: ReadonlyArray<Invariant>;
  };
}
