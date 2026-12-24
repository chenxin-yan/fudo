import type { Artifacts } from '../tla/compile.ts';

export interface TlcEvidence {
  readonly _tag: 'Tlc';
  readonly artifacts: Artifacts;
  readonly messages: ReadonlyArray<{ readonly code: number; readonly severity: number; readonly text: string }>;
  readonly trace: string | undefined;
  readonly status: number | null;
  readonly timedOut: boolean;
  readonly checker: {
    readonly jar: string;
    /** SHA-256 of the JAR used for this query, not a trust check. */
    readonly sha256: string;
    readonly version: string | undefined;
    readonly jvm: string;
    readonly command: ReadonlyArray<string>;
    readonly timeoutMs: number;
  };
}
