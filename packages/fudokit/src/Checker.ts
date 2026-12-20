import { Context, Schema } from 'effect';
import type { Effect } from 'effect';

import type { Scalar } from './model/nodes.ts';
import type { Artifacts } from './tla/compile.ts';
import type { TlcEvidence } from './tlc/evidence.ts';

// Each provider keeps its native replay data; never fabricate JVM fields for another engine.
export type Evidence = TlcEvidence;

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

export interface QueryObservation {
  readonly evidence: Evidence;
  readonly initialStates: number | undefined;
  readonly distinctStates: number | undefined;
  readonly generatedStates: number | undefined;
  readonly scope: 'finite-instance';
}

/** A provider decodes its native protocol. It does not decide whether the specification passed. */
export type QueryResult = QueryObservation &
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
