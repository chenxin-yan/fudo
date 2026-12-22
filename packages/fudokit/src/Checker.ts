import type { Scalar } from './model/nodes.ts';
import type { TlaTsEvidence } from './tla-ts/evidence.ts';
import type { Artifacts } from './tla/compile.ts';
import type { TlcEvidence } from './tlc/evidence.ts';

// Each provider keeps its native replay data; never fabricate JVM fields for another engine.
export type Evidence = TlcEvidence | TlaTsEvidence;

export interface CheckOptions {
  /** Wall-clock budget per query, including checker startup. Both built-in providers default to 30,000 ms. */
  readonly timeoutMs?: number | undefined;
  /** Aborts the call, not just one query. */
  readonly signal?: AbortSignal | undefined;
}

export class CheckerError extends Error {
  readonly _tag = 'CheckerError';

  constructor({ message }: { readonly message: string }, options?: ErrorOptions) {
    super(message, options);
    this.name = this._tag;
  }
}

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

export interface Checker {
  readonly run: (artifacts: Artifacts, options: CheckOptions) => Promise<QueryResult>;
}
