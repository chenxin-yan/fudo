import { CheckerError } from './Checker.ts';
import type { Instance, ActionOf, StateOf } from './model/builder.ts';
import { build, modelOf } from './model/builder.ts';
import type { Boundary, Conformance, Outcomes } from './model/projection.ts';
import { InputError } from './Schema.ts';
import type { Report as ModelReport } from './Spec.ts';
import { execute } from './testing/driver.ts';
import type { Driver, RuntimeDriver, CapabilitiesOf, Outcome } from './testing/driver.ts';
import { generateCases } from './testing/generate.ts';
import type { Generation } from './testing/generate.ts';
import { validateHistory } from './testing/history.ts';
import type { Validation } from './testing/history.ts';
import { mismatch } from './testing/mismatch.ts';
import type { Bounds, Capabilities, History, Scenario } from './testing/types.ts';
import { canonical, identity, ObservationError, prepare, readHistory } from './testing/wire.ts';
import { diagnostic as modelDiagnostic } from './verification/assert.ts';
import { checkModel } from './verification/check.ts';
import type { RunOptions } from './verification/check.ts';
import { typed } from './verification/traces.ts';

export type { Driver, Generation, Validation, Bounds, History, Scenario, ModelReport };
export type { Json, Path } from './canonical.ts';
export type { Evidence, Loop, QueryObservation, Step } from './Checker.ts';
export type { Fairness, Scalar } from './model/nodes.ts';
export type { TlaTsEvidence } from './tla-ts/evidence.ts';
export type { Artifacts } from './tla/compile.ts';
export type { TlcEvidence } from './tlc/evidence.ts';
export { HistoryCheckError } from './testing/history.ts';
export type { Diagnostic } from './testing/history.ts';
export { ModelCheckError } from './verification/check.ts';
export type { ModelChecks } from './verification/check.ts';
export type { Finding, Progress, Reachability } from './verification/report.ts';
export type { Attempt, Input, Request, Search } from './testing/types.ts';
export type { ModelEvidence } from './testing/wire.ts';
export { canonical, parse, scenarioId, modelEvidence, readModelEvidence } from './testing/wire.ts';

export type { CapabilitiesOf };
export type { Context } from './testing/driver.ts';
type For<I extends Instance> = Conformance<Awaited<ReturnType<typeof build<I>>>>;
type Source = Scenario | string | Uint8Array;
type Goals<P extends Conformance> = {
  [K in keyof Outcomes<P> & string]: Outcome<K, Outcomes<P>[K]>;
}[keyof Outcomes<P> & string];
type Bounded<P extends Conformance> = Omit<Bounds, 'endOn'> & {
  readonly endOn?: ReadonlyArray<[Goals<P>] extends [never] ? string : Goals<P>>;
};
type Select<P extends Conformance = Conformance> =
  | { readonly generate: Bounded<P>; readonly cases?: never }
  | { readonly cases: ReadonlyArray<Source>; readonly generate?: never };
type Options<P extends Conformance, D> = RunOptions & { readonly projection: P; readonly driver: D };
type External = { readonly scenario: Source; readonly history: History | string | Uint8Array };

export interface Result {
  readonly scenario: Scenario;
  readonly status: 'Unattempted' | 'Error' | 'Cancelled' | Validation['_tag'];
  readonly history?: History;
  readonly validation?: Validation;
}

interface SuiteEvidence<I extends Instance> {
  model?: ModelReport<I>;
  generation?: Generation;
}

// Keep inferred reports nameable without exposing the model builder's generic defaults.
export type AnyInstance = Instance;

export interface Report<I extends Instance = AnyInstance> extends Readonly<SuiteEvidence<I>> {
  readonly _tag:
    | 'Passed'
    | 'Mismatch'
    | 'Incomplete'
    | 'Inconclusive'
    | 'ModelFailed'
    | 'InvalidInput'
    | 'Error'
    | 'Cancelled';
  readonly scenarios: ReadonlyArray<Scenario>;
  readonly cases: ReadonlyArray<Result>;
  readonly queries: Readonly<{ model: number; generation: number; history: number; localization: number }>;
  readonly gaps: ReadonlyArray<string>;
  readonly cause?: unknown;
}

function checkCapabilities(boundary: Boundary, driver: Capabilities) {
  const requiredAims = new Map<string, string>();
  for (const [name, choices] of Object.entries(driver.inputs ?? {})) {
    if (!boundary.payloads.includes(name) || !Array.isArray(choices) || !choices.length) {
      throw new InputError([{ path: ['inputs', name], message: 'Expected choices for a payload command' }]);
    }
  }
  for (const [name, control] of Object.entries(driver.controls ?? {})) {
    const path = ['controls', name];
    const { command, aim, attempts, required = true } = control;
    if (!name || !Object.hasOwn(boundary.outcomes, command)) {
      throw new InputError([{ path, message: 'Expected a named control on a projected command' }]);
    }
    const allowed = boundary.outcomes[command];
    if (aim !== undefined && !(allowed === 'atomic' ? aim === command : allowed?.includes(aim))) {
      throw new InputError([{ path: [...path, 'aim'], message: 'Unknown completion for this command' }]);
    }
    if (
      !Array.isArray(attempts) ||
      !attempts.length ||
      attempts.some((n: number) => !Number.isSafeInteger(n) || n < 1)
    ) {
      throw new InputError([{ path: [...path, 'attempts'], message: 'Expected positive attempt positions' }]);
    }
    if (required && aim !== undefined) {
      requiredAims.set(name, aim);
    }
  }
  return requiredAims;
}

function authorize(scenario: Scenario, driver: Capabilities, gaps: Array<string>) {
  for (const [index, { command, control }] of scenario.steps.entries()) {
    const { name } = command;
    const path = ['steps', index];
    if (Object.hasOwn(command, 'payload')) {
      const choices = driver.inputs && Object.hasOwn(driver.inputs, name) ? driver.inputs[name] : undefined;
      if (!choices?.some(input => canonical(input) === canonical(command.payload))) {
        throw new InputError([
          { path: [...path, 'command', 'payload'], message: 'Request not authorized by driver inputs' },
        ]);
      }
    }
    if (control !== null) {
      const spec = driver.controls && Object.hasOwn(driver.controls, control) ? driver.controls[control] : undefined;
      if (spec?.command !== name || !spec.attempts.includes(index + 1)) {
        throw new InputError([{ path: [...path, 'control'], message: 'Control not authorized for this attempt' }]);
      }
      if (!driver.supportedControls?.includes(control)) {
        gaps.push(`Unsupported control: ${control}`);
      }
    }
  }
}

export type Exchange = (scenario: string, signal: AbortSignal) => Promise<string | Uint8Array>;
type Preflight = (scenarios: ReadonlyArray<string>) => void | Promise<void>;
export type ExternalSuite<I extends Instance = AnyInstance> = (
  exchange: Exchange,
  options?: {
    readonly cases?: ReadonlyArray<string>;
    readonly signal?: AbortSignal;
    readonly preflight?: Preflight;
  },
) => Promise<Report<I>>;

type Operation =
  | ({
      readonly kind: 'external';
      readonly driver: Capabilities;
      readonly exchange: Exchange;
      readonly preflight: Preflight | undefined;
    } & Select)
  | ({ readonly kind: 'check'; readonly driver: RuntimeDriver } & Select)
  | { readonly kind: 'generate'; readonly driver: Capabilities; readonly generate: Bounds }
  | ({ readonly kind: 'validate'; readonly driver: Capabilities } & External);

async function run<I extends Instance>(
  instance: I,
  options: Options<For<I>, Capabilities> & Operation,
): Promise<Report<I>> {
  const { checker, projection, driver, timeoutMs, signal = new AbortController().signal } = options;
  const queries = { model: 0, generation: 0, history: 0, localization: 0 };
  const cases: Array<Result> = [];
  const gaps: Array<string> = [];
  const evidence: SuiteEvidence<I> = {};
  const report = (_tag: Report<I>['_tag']): Report<I> => ({
    _tag,
    ...evidence,
    scenarios: cases.map(result => result.scenario),
    cases,
    queries,
    gaps,
  });
  function count(kind: keyof typeof queries): RunOptions {
    return {
      timeoutMs,
      signal,
      checker: {
        run(artifacts, settings) {
          queries[kind]++;
          if (kind === 'history') {
            kind = 'localization';
          }
          return checker.run(artifacts, settings);
        },
      },
    };
  }

  let active: Result | undefined;
  let index = 0;
  try {
    signal.throwIfAborted();
    if (typeof checker?.run !== 'function') {
      throw new InputError([{ path: ['checker'], message: 'Supply an explicit checker' }]);
    }
    if (
      (options.kind === 'check' || options.kind === 'external') &&
      ((options.generate === undefined) === (options.cases === undefined) ||
        (options.cases !== undefined && (!Array.isArray(options.cases) || !options.cases.length)))
    ) {
      throw new InputError([{ path: ['cases'], message: 'Supply generate or a nonempty cases list, not both' }]);
    }
    if (options.kind === 'generate' && !options.generate) {
      throw new InputError([{ path: ['generate'], message: 'Supply generation bounds' }]);
    }
    const built = await build(instance, { signal });
    const model = modelOf(built);
    const boundary = await projection(built);
    const pendingAims = checkCapabilities(boundary, driver);
    const id = identity(built, boundary, driver.revision);
    const raw = await checkModel(model, count('model'));
    evidence.model = typed<StateOf<I>, ActionOf<I>>(model, raw);
    if (raw._tag !== 'Passed') {
      return report(raw._tag === 'Inconclusive' ? 'Inconclusive' : 'ModelFailed');
    }

    let sources: ReadonlyArray<Source>;
    if (options.kind === 'validate') {
      sources = [options.scenario];
    } else if (options.generate !== undefined) {
      const generation = await generateCases(
        model,
        boundary,
        driver,
        options.generate,
        count('generation'),
        raw.reachability,
      );
      evidence.generation = generation;
      gaps.push(...generation.gaps);
      sources = generation.sequences.map(steps => ({ format: 'scenario/1', ...id, steps }));
    } else {
      sources = options.cases;
    }

    // Validate and authorize the entire suite before opening even the first session.
    const plans = [];
    for (const source of sources) {
      signal.throwIfAborted();
      const plan = await prepare(source, id, boundary, signal);
      authorize(plan.scenario, driver, gaps);
      plans.push(plan);
      cases.push({ status: 'Unattempted', scenario: plan.scenario });
    }
    signal.throwIfAborted();
    if (evidence.generation?._tag === 'Inconclusive') {
      return report('Inconclusive');
    }
    if (!plans.length || gaps.length || evidence.generation?._tag === 'Incomplete') {
      return report('Incomplete');
    }
    if (options.kind === 'generate') {
      return report('Passed');
    }

    if (options.kind === 'external') {
      await options.preflight?.(plans.map(plan => canonical(plan.scenario)));
    }
    for (const plan of plans) {
      signal.throwIfAborted();
      const { scenario } = plan;
      active = { scenario, status: 'Error' };
      let history: History;
      if (options.kind === 'check') {
        history = await execute(options.driver, plan, boundary, signal);
      } else {
        const data =
          options.kind === 'validate' ? options.history : await options.exchange(canonical(scenario), signal);
        signal.throwIfAborted();
        history = await readHistory(data, scenario, boundary);
      }
      active = { ...active, history };
      const validation = await validateHistory(model, boundary, history, count('history'));
      cases[index++] = { scenario, history, validation, status: validation._tag };
      active = undefined;
      switch (validation._tag) {
        case 'Matched':
          break;
        case 'Mismatch':
          return report('Mismatch');
        case 'Inconclusive':
          return report('Inconclusive');
        case 'Unavailable':
          gaps.push(`Case ${index}, request ${validation.index} unavailable on observed branch`);
          break;
      }
      // An unavailable request still has a verified prefix. Never credit its unverified suffix.
      for (const { attempt, fired, outcome } of history.attempts) {
        if (validation._tag === 'Unavailable' && attempt >= validation.index) {
          break;
        }
        if (fired !== null && pendingAims.get(fired) === outcome) {
          pendingAims.delete(fired);
        }
      }
    }
    // Only generated executions promise coverage. An explicit replay checks just its supplied history.
    if (evidence.generation) {
      for (const [name, aim] of pendingAims) {
        gaps.push(`No verified attempt with control ${name} produced ${aim}`);
      }
    }
    return report(gaps.length ? 'Incomplete' : 'Passed');
  } catch (error) {
    if (active) {
      cases[index] = { ...active, status: signal.aborted ? 'Cancelled' : 'Error' };
    }
    const tag = signal.aborted
      ? 'Cancelled'
      : error instanceof Error && (error.name === 'InputError' || error.name === 'InvalidModel')
        ? 'InvalidInput'
        : 'Error';
    return { ...report(tag), cause: error };
  }
}

/** Derive portable inputs without opening application resources. */
export function generate<I extends Instance, P extends For<I>>(
  instance: I,
  options: Options<P, CapabilitiesOf<NoInfer<P>>> & { readonly generate: Bounded<NoInfer<P>> },
) {
  return run(instance, { ...options, kind: 'generate' });
}

/** Check an external history without replaying it. */
export function validate<I extends Instance, P extends For<I>>(
  instance: I,
  options: Options<P, CapabilitiesOf<NoInfer<P>>> & External,
) {
  return run(instance, { ...options, kind: 'validate' });
}

/** Check one snapshot for an entire external run. Exchange only the authorized wire data. */
export function external<I extends Instance, P extends For<I>>(
  instance: I,
  options: Omit<Options<P, CapabilitiesOf<NoInfer<P>>>, 'signal'> & { readonly generate: Bounded<NoInfer<P>> },
): ExternalSuite<I> {
  const { generate, ...common } = options;
  return (exchange, request) => {
    const { cases: replay, signal } = request ?? {};
    return run(instance, {
      ...common,
      signal,
      kind: 'external',
      exchange,
      preflight: request?.preflight,
      ...(replay === undefined ? { generate } : { cases: replay }),
    });
  };
}

/** Run a bounded suite or replay exactly the supplied inputs. */
export function check<I extends Instance, P extends For<I>>(
  instance: I,
  options: Options<P, Driver<NoInfer<P>>> & Select<NoInfer<P>>,
) {
  return run(instance, { ...options, kind: 'check' });
}

function diagnostic(report: Report) {
  const status = report._tag === 'Incomplete' ? 'Unavailable' : report._tag === 'InvalidInput' ? 'Error' : report._tag;
  const index = report.cases.findIndex(c => c.status === status);
  const result = report.cases[index];
  if (result && report._tag === 'InvalidInput' && report.cause instanceof ObservationError) {
    return `InvalidInput in case ${index + 1}: ${report.cause.message}`;
  }
  if (result?.validation?._tag === 'Mismatch') {
    return mismatch(index + 1, result.scenario, result.validation.index);
  }
  const model = report.model;
  if (model && model._tag !== 'Passed') {
    return `Model ${modelDiagnostic(model)}`;
  }
  const detail = report.cause instanceof CheckerError ? report.cause.message : report.gaps.join('; ');
  return `${report._tag}${result ? ` in case ${index + 1}` : ''}: ${detail || 'see report for evidence'}`;
}

export class CaseError extends Error {
  readonly report: Report;
  constructor(report: Report) {
    super(diagnostic(report), { cause: report.cause });
    this.name = 'CaseError';
    this.report = report;
    // Node prints enumerable properties of uncaught errors, including the full execution history.
    Object.defineProperty(this, 'report', { enumerable: false });
  }

  // Vitest serializes even non-enumerable error properties for CI unless we supply a summary.
  toJSON() {
    return { name: this.name, message: this.message };
  }
}

/** Require success. The exception retains the same report; no checker is rerun. */
export async function assert<I extends Instance, P extends For<I>>(
  instance: I,
  options: Options<P, Driver<NoInfer<P>>> & Select<NoInfer<P>>,
): Promise<void> {
  const report = await check(instance, options);
  if (report._tag !== 'Passed') {
    throw new CaseError(report);
  }
}
