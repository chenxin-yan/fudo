import { Context, Effect, Schema } from 'effect';

import type { Artifacts } from './internal/compile.ts';
import { InvalidModel } from './internal/domain.ts';
import type { Evidence } from './internal/evidence.ts';
import type { Scalar } from './internal/model.ts';

export interface CheckOptions {
  /** Wall-clock budget per query, including checker startup. */
  readonly timeoutMs?: number;
}

export class CheckerError extends Schema.TaggedError<CheckerError>()('CheckerError', {
  message: Schema.String,
}) {}

export type Loop =
  | { readonly _tag: 'Stuttering' }
  | { readonly _tag: 'Cycle'; readonly toIndex: number; readonly action: string };

export interface Step {
  readonly action?: string;
  readonly state: Readonly<Record<string, Scalar>>;
}

export interface Observation {
  readonly evidence: Evidence;
  readonly initialStates: number | undefined;
  readonly distinctStates: number | undefined;
  readonly generatedStates: number | undefined;
  readonly scope: 'finite-instance';
}

export type Finding = Observation &
  (
    | { readonly _tag: 'Passed'; readonly reason: 'complete' }
    | {
        readonly _tag: 'Violation';
        readonly reason: 'temporal';
        readonly property: string;
        readonly trace: ReadonlyArray<Step>;
        readonly loop: Loop;
      }
    | {
        readonly _tag: 'Violation';
        readonly reason: 'schema';
        readonly property: 'TypeOK';
        readonly trace: ReadonlyArray<Step>;
      }
    | {
        readonly _tag: 'Violation';
        readonly reason: 'terminal-overlap';
        readonly property: 'terminal';
        readonly trace: ReadonlyArray<Step>;
      }
    | {
        readonly _tag: 'Violation';
        readonly reason: 'invariant';
        readonly property: string;
        readonly trace: ReadonlyArray<Step>;
      }
    | { readonly _tag: 'Deadlock'; readonly reason: 'deadlock'; readonly trace: ReadonlyArray<Step> }
    | { readonly _tag: 'Inconclusive'; readonly reason: 'timeout' }
  );

/** A provider decodes its native protocol. It does not decide whether the specification passed. */
export type QueryResult = Observation &
  (
    | { readonly _tag: 'Completed' }
    | { readonly _tag: 'ViolatedProgress'; readonly trace: ReadonlyArray<Step>; readonly loop: Loop }
    | { readonly _tag: 'ViolatedInvariant'; readonly id: string; readonly trace: ReadonlyArray<Step> }
    | { readonly _tag: 'Deadlock'; readonly reason: 'deadlock'; readonly trace: ReadonlyArray<Step> }
    | { readonly _tag: 'Inconclusive'; readonly reason: 'timeout' }
  );

export class Checker extends Context.Service<
  Checker,
  {
    readonly run: (artifacts: Artifacts, options: CheckOptions) => Effect.Effect<QueryResult, CheckerError>;
  }
>()('fudokit/Checker') {}

type Witness = Observation & { readonly _tag: 'Witness'; readonly trace: ReadonlyArray<Step> };

function positiveCount(value: number | undefined) {
  return value !== undefined && Number.isSafeInteger(value) && value > 0;
}

export const checkQuery = Effect.fnUntraced(function* (
  artifacts: Artifacts,
  options: CheckOptions,
): Effect.fn.Return<Finding | Witness, InvalidModel | CheckerError, Checker> {
  const checker = yield* Checker;
  const result = yield* checker.run(artifacts, options);
  if (result._tag === 'Completed' && result.initialStates === 0) {
    return yield* new InvalidModel({ path: 'init', message: 'Initial conditions admit no states' });
  }
  switch (result._tag) {
    case 'Inconclusive':
    case 'Deadlock':
      return result;
    case 'Completed':
      if (!positiveCount(result.initialStates) || !positiveCount(result.distinctStates)) {
        return yield* new CheckerError({ message: 'Missing evidence of nonempty exploration' });
      }
      return { ...result, _tag: 'Passed', reason: 'complete' };
    case 'ViolatedProgress':
      if (artifacts.temporal === undefined) {
        return yield* new CheckerError({ message: 'Unexpected temporal counterexample' });
      }
      return { ...result, _tag: 'Violation', reason: 'temporal', property: artifacts.temporal };
    case 'ViolatedInvariant': {
      const { id, ...observation } = result;
      if (id === 'NoWitness' && artifacts.names.invariants.NoWitness !== undefined) {
        return { ...observation, _tag: 'Witness' };
      }
      if (id === 'TerminalIsIdle' && artifacts.names.invariants.TerminalIsIdle !== undefined) {
        return { ...observation, _tag: 'Violation', reason: 'terminal-overlap', property: 'terminal' };
      }
      if (id === 'TypeOK') {
        return { ...observation, _tag: 'Violation', reason: 'schema', property: id };
      }
      const property = artifacts.names.invariants[id];
      if (typeof property !== 'string') {
        return yield* new CheckerError({ message: 'Unknown invariant: ' + id });
      }
      return { ...observation, _tag: 'Violation', reason: 'invariant', property };
    }
  }
});
