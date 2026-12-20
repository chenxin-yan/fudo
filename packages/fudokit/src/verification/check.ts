import { Effect } from 'effect';

import { Checker, CheckerError } from '../Checker.ts';
import type { CheckOptions, QueryObservation, Step } from '../Checker.ts';
import { InvalidModel } from '../model/domain.ts';
import { declarations } from '../model/nodes.ts';
import type { Model } from '../model/nodes.ts';
import { compile } from '../tla/compile.ts';
import type { Artifacts } from '../tla/compile.ts';
import { makeReport, observation } from './report.ts';
import type { Finding, Progress, Reachability, Report } from './report.ts';

type Witness = QueryObservation & { readonly _tag: 'Witness'; readonly trace: ReadonlyArray<Step> };

function positiveCount(value: number | undefined) {
  return value !== undefined && Number.isSafeInteger(value) && value > 0;
}

const checkQuery = Effect.fnUntraced(function* (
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
      const { id, ...failure } = result;
      if (id === 'NoWitness' && artifacts.names.invariants.NoWitness !== undefined) {
        return { ...failure, _tag: 'Witness' };
      }
      if (id === 'TerminalIsIdle' && artifacts.names.invariants.TerminalIsIdle !== undefined) {
        return { ...failure, _tag: 'Violation', reason: 'terminal-overlap', property: 'terminal' };
      }
      if (id === 'TypeOK') {
        return { ...failure, _tag: 'Violation', reason: 'schema', property: id };
      }
      const property = artifacts.names.invariants[id];
      if (typeof property !== 'string') {
        return yield* new CheckerError({ message: 'Unknown invariant: ' + id });
      }
      return { ...failure, _tag: 'Violation', reason: 'invariant', property };
    }
  }
});

export const checkModel = Effect.fnUntraced(function* (
  model: Model,
  options: CheckOptions,
): Effect.fn.Return<Report, InvalidModel | CheckerError, Checker> {
  const safety = yield* checkQuery(compile(model), options);
  if (safety._tag === 'Witness') {
    return yield* new CheckerError({ message: 'Unexpected witness during safety checking' });
  }
  const reachability: Array<Reachability> = [];
  // A witness ends its own search early. It must never stop the safety run.
  for (const target of model[declarations].targets) {
    const result = yield* checkQuery(compile(model, target), options);
    const search = { name: target.name, ...observation(result) };
    if (result._tag === 'Witness') {
      reachability.push({ ...search, _tag: 'Reached', witness: result.trace });
    } else if (result._tag === 'Passed') {
      reachability.push({ ...search, _tag: 'Unreachable' });
    } else {
      reachability.push({ ...search, _tag: 'Inconclusive', stop: result });
    }
  }
  const progress: Array<Progress> = [];
  for (const property of model[declarations].temporal) {
    const artifacts = compile(model, property);
    const result = yield* checkQuery(artifacts, options);
    if (result._tag === 'Witness') {
      return yield* new CheckerError({ message: 'Unexpected witness during progress checking' });
    }
    progress.push({ ...result, name: property.name, fairness: artifacts.fairness });
  }
  return makeReport(safety, reachability, progress);
});
