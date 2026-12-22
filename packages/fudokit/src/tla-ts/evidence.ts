import type { Artifacts } from '../tla/compile.ts';

export interface TlaTsEvidence {
  readonly _tag: 'TlaTs';
  readonly artifacts: Artifacts;
  readonly timedOut: boolean;
  /** JSON of the native check result, absent if the worker timed out. */
  readonly native: string | undefined;
  readonly checker: {
    readonly version: '0.0.24';
    readonly timeoutMs: number | undefined;
    readonly workers: 1;
    readonly seed: '1';
    readonly fingerprintPolynomial: 0;
    readonly livenessCheck: 'final';
    readonly compatibility: 'master';
    readonly isFingerprintDistanceSkipped: true;
  };
}
