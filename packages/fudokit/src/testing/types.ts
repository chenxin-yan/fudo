import type { QueryObservation } from '../Checker.ts';
import type { Scalar } from '../model/nodes.ts';
import type { Finding } from '../verification/report.ts';
import type { Trace } from '../verification/traces.ts';

export type Search =
  | Extract<Finding, { _tag: 'Passed' | 'Inconclusive' }>
  | (QueryObservation & { readonly _tag: 'Witness'; readonly trace: Trace<unknown, string> });

export interface Identity {
  readonly instanceId: string;
  readonly projectionId: string;
  readonly revision: string;
}

export interface Request {
  readonly name: string;
  readonly payload?: unknown;
}

export interface Input {
  readonly command: Request;
  readonly control: string | null;
}

export interface Scenario extends Identity {
  readonly format: 'scenario/1';
  readonly steps: ReadonlyArray<Input>;
}

export type Observation = Readonly<Record<string, Scalar>>;

export interface Attempt {
  readonly attempt: number;
  readonly command: Request;
  readonly outcome: string;
  readonly fired: string | null;
  readonly observed: Observation;
}

export interface History extends Identity {
  readonly format: 'history/1';
  readonly scenarioId: string;
  readonly initial: Observation;
  readonly attempts: ReadonlyArray<Attempt>;
}

export interface Control {
  readonly command: string;
  readonly attempts: ReadonlyArray<number>;
  /** Generation target. A required aim must also occur on a matching controlled attempt in a generated run. */
  readonly aim?: string;
  readonly required?: boolean;
}

export interface Capabilities {
  readonly revision: string;
  readonly inputs?: Readonly<Record<string, ReadonlyArray<unknown>>>;
  readonly controls?: Readonly<Record<string, Control>>;
  readonly supportedControls?: ReadonlyArray<string>;
}

export interface Bounds {
  readonly maxCommands: number;
  readonly maxCases: number;
  readonly endOn?: ReadonlyArray<string>;
}

export interface Prepared {
  readonly scenario: Scenario;
  readonly commands: ReadonlyArray<Request>;
}
