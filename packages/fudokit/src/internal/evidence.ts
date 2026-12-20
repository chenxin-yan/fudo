import type { Artifacts } from './compile.ts';

export interface TlcEvidence {
  readonly _tag: 'Tlc';
  readonly artifacts: Artifacts;
  readonly messages: ReadonlyArray<{ readonly code: number; readonly severity: number; readonly text: string }>;
  readonly trace: string | undefined;
  readonly status: number | null;
  readonly timedOut: boolean;
  readonly checker: {
    readonly release: string;
    readonly sha256: string;
    readonly version: string | undefined;
    readonly jvm: string;
    readonly command: ReadonlyArray<string>;
    readonly timeoutMs: number | undefined;
  };
}

// Each provider keeps its native replay data; never fabricate JVM fields for another engine.
export type Evidence = TlcEvidence;
