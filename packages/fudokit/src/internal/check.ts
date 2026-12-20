import { Effect } from 'effect';

import type { Artifacts } from './compile.ts';
import { compile } from './compile.ts';
import type { InvalidModel } from './domain.ts';
import { declarations } from './model.ts';
import type { Model } from './model.ts';
import { decode, decodeSearch } from './report.ts';
import type { Finding, Observation, Step } from './report.ts';
import { run } from './runner.ts';
import type { CheckerError, CheckOptions, Evidence } from './runner.ts';

export type Reachability = { readonly name: string; readonly evidence: Evidence } & (
  | { readonly _tag: 'Reached'; readonly witness: ReadonlyArray<Step> }
  | { readonly _tag: 'Unreachable' }
  | { readonly _tag: 'Inconclusive' }
);

export type Progress = Finding & { readonly name: string; readonly fairness: Artifacts['fairness'] };

export type Report = (Finding | (Observation & { readonly _tag: 'Unreachable'; readonly reason: 'unreachable' })) & {
  /** The independent safety run, even when a temporal counterexample takes precedence. */
  readonly safety: Finding;
  readonly progress: ReadonlyArray<Progress>;
  readonly reachability: ReadonlyArray<Reachability>;
};

export const checkModel = Effect.fnUntraced(function* (
  model: Model,
  options: CheckOptions,
): Effect.fn.Return<Report, InvalidModel | CheckerError> {
  const primary = yield* decode(yield* run(compile(model), options));
  const reachability: Array<Reachability> = [];
  // A witness ends its own search early. It must never stop the safety run.
  for (const target of model[declarations].targets) {
    const evidence = yield* run(compile(model, target), options);
    const result = yield* decodeSearch(evidence);
    const name = target.name;
    if (result._tag === 'Witness') {
      reachability.push({ name, evidence, _tag: 'Reached', witness: result.trace });
    } else {
      reachability.push({ name, evidence, _tag: result._tag === 'Passed' ? 'Unreachable' : 'Inconclusive' });
    }
  }
  const progress: Array<Progress> = [];
  let violation: Finding | undefined;
  for (const property of model[declarations].temporal) {
    const artifacts = compile(model, property);
    const result = yield* decode(yield* run(artifacts, options));
    if (result._tag === 'Violation' || result._tag === 'Deadlock') {
      violation ??= result;
    }
    progress.push({ ...result, name: property.name, fairness: artifacts.fairness });
  }
  const runs = { safety: primary, reachability, progress };
  if (violation && (primary._tag === 'Passed' || primary._tag === 'Inconclusive')) {
    return { ...violation, ...runs };
  }
  const report: Report = { ...primary, ...runs };
  if (primary._tag === 'Passed') {
    if (reachability.some(r => r._tag === 'Unreachable')) {
      return { ...report, _tag: 'Unreachable', reason: 'unreachable' };
    }
    if (reachability.some(r => r._tag === 'Inconclusive') || progress.some(r => r._tag === 'Inconclusive')) {
      return { ...report, _tag: 'Inconclusive', reason: 'incomplete-obligation' };
    }
  }
  return report;
});
