import { CheckerError } from '../Checker.ts';
import type { Checker, CheckOptions, QueryObservation, Step } from '../Checker.ts';
import { InvalidModel } from '../model/domain.ts';
import { declarations } from '../model/nodes.ts';
import type { Model } from '../model/nodes.ts';
import { compile } from '../tla/compile.ts';
import type { Artifacts } from '../tla/compile.ts';
import { makeReport, observation } from './report.ts';
import type { Finding, Progress, Reachability, Report } from './report.ts';
import { traceReader } from './traces.ts';

type Witness = QueryObservation & { readonly _tag: 'Witness'; readonly trace: ReadonlyArray<Step> };

function positiveCount(value: number | undefined) {
  return value !== undefined && Number.isSafeInteger(value) && value > 0;
}

export async function checkQuery(
  artifacts: Artifacts,
  checker: Checker,
  options: CheckOptions,
): Promise<Finding | Witness> {
  options.signal?.throwIfAborted();
  const result = await checker.run(artifacts, options);
  options.signal?.throwIfAborted();
  if (!result || typeof result !== 'object') {
    throw new CheckerError({ message: 'Missing checker result' });
  }
  if (result._tag === 'Completed' && result.initialStates === 0) {
    throw new InvalidModel({ path: 'init', message: 'Initial conditions admit no states' });
  }
  // Only carry the fields for this outcome. Extra provider keys would break 'in' narrowing.
  const common = observation(result);
  switch (result._tag) {
    case 'Inconclusive':
      if (result.reason !== 'timeout') {
        throw new CheckerError({ message: 'Unexpected checker stop reason' });
      }
      return { ...common, _tag: 'Inconclusive', reason: 'timeout' };
    case 'Deadlock':
      if (result.reason !== 'deadlock') {
        throw new CheckerError({ message: 'Unexpected deadlock reason' });
      }
      return { ...common, _tag: 'Deadlock', reason: 'deadlock', trace: result.trace };
    case 'Completed':
      if (!positiveCount(result.initialStates) || !positiveCount(result.distinctStates)) {
        throw new CheckerError({ message: 'Missing evidence of nonempty exploration' });
      }
      return { ...common, _tag: 'Passed', reason: 'complete' };
    case 'ViolatedProgress':
      if (artifacts.temporal === undefined) {
        throw new CheckerError({ message: 'Unexpected temporal counterexample' });
      }
      return {
        ...common,
        _tag: 'Violation',
        reason: 'temporal',
        property: artifacts.temporal,
        trace: result.trace,
        loop: result.loop,
      };
    case 'ViolatedInvariant': {
      const { id, trace } = result;
      const failure = { ...common, trace };
      if (id === 'NoWitness' && artifacts.names.invariants.NoWitness !== undefined) {
        return { ...failure, _tag: 'Witness' };
      }
      if (id === 'TerminalIsIdle' && artifacts.names.invariants.TerminalIsIdle !== undefined) {
        return { ...failure, _tag: 'Violation', reason: 'terminal-overlap', property: 'terminal' };
      }
      if (id === 'TypeOK') {
        return { ...failure, _tag: 'Violation', reason: 'schema', property: id };
      }
      const property =
        typeof id === 'string' && Object.hasOwn(artifacts.names.invariants, id)
          ? artifacts.names.invariants[id]
          : undefined;
      if (typeof property !== 'string') {
        throw new CheckerError({ message: 'Unknown invariant: ' + id });
      }
      return { ...failure, _tag: 'Violation', reason: 'invariant', property };
    }
    default:
      throw new CheckerError({ message: 'Unknown checker outcome' });
  }
}

export interface RunOptions extends CheckOptions {
  readonly checker: Checker;
}

/** Completed queries only. The failed query has no finding or verdict. */
export class QueryError<P> extends CheckerError {
  readonly partial: P;

  constructor(query: string, partial: P, cause: unknown) {
    const detail = cause instanceof CheckerError ? ': ' + cause.message : '';
    super({ message: `Failed to check ${query}${detail}` }, { cause });
    this.partial = partial;
  }
}

/** Provider paths use flat state keys, before model-specific trace decoding. */
export type ModelChecks = Pick<Report, 'safety' | 'reachability' | 'progress'>;

export class ModelCheckError extends QueryError<ModelChecks> {}

export function onQueryError(signal: AbortSignal | undefined, wrap: (cause: unknown) => CheckerError) {
  return (cause: unknown): never => {
    signal?.throwIfAborted();
    if (cause instanceof Error && (cause.name === 'InvalidModel' || cause.name === 'InputError')) {
      throw cause;
    }
    throw wrap(cause);
  };
}

export async function checkModel(model: Model, { checker, ...options }: RunOptions): Promise<Report> {
  const reader = traceReader(model);
  // Partial errors expose raw provider results before the final typed report is
  // assembled. Check each path before admitting it to the completed prefix.
  async function query(artifacts: Artifacts) {
    const result = await checkQuery(artifacts, checker, options);
    if ('trace' in result) {
      reader.trace(result.trace, result._tag === 'Violation' && result.reason === 'schema');
      if (result._tag === 'Violation' && result.reason === 'temporal') {
        reader.loop(result.loop, result.trace.length);
      }
    }
    return result;
  }

  const safety = await query(compile(model));
  if (safety._tag === 'Witness') {
    throw new CheckerError({ message: 'Unexpected witness during safety checking' });
  }
  const reachability: Array<Reachability> = [];
  const progress: Array<Progress> = [];
  const partial = { safety, reachability, progress };
  const failed = (label: string) => onQueryError(options.signal, cause => new ModelCheckError(label, partial, cause));
  // A witness ends its own search early. It must never stop the safety run.
  for (const target of model[declarations].targets) {
    const result = await query(compile(model, target)).catch(failed(`reachability ${target.name}`));
    const search = { name: target.name, ...observation(result) };
    if (result._tag === 'Witness') {
      reachability.push({ ...search, _tag: 'Reached', witness: result.trace });
    } else if (result._tag === 'Passed') {
      reachability.push({ ...search, _tag: 'Unreachable' });
    } else {
      reachability.push({ ...search, _tag: 'Inconclusive', stop: result });
    }
  }
  for (const property of model[declarations].temporal) {
    const artifacts = compile(model, property);
    const result = await query(artifacts).catch(failed(`progress ${property.name}`));
    if (result._tag === 'Witness') {
      throw new CheckerError({ message: 'Unexpected witness during progress checking' });
    }
    progress.push({ ...result, name: property.name, fairness: artifacts.fairness });
  }
  return makeReport(safety, reachability, progress);
}
