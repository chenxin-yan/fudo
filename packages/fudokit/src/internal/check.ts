import { Effect } from 'effect';

import { compile } from './compile.ts';
import type { InvalidModel } from './domain.ts';
import { declarations } from './model.ts';
import type { Model } from './model.ts';
import { decode } from './report.ts';
import type { Finding, Observation, Step } from './report.ts';
import { run } from './runner.ts';
import type { CheckerError, CheckOptions, Evidence } from './runner.ts';

export type Reachability = { readonly name: string; readonly evidence: Evidence } & (
  | { readonly _tag: 'Reached'; readonly witness: ReadonlyArray<Step> }
  | { readonly _tag: 'Unreachable' }
  | { readonly _tag: 'Inconclusive' }
);

export type Report = (Finding | (Observation & { readonly _tag: 'Unreachable'; readonly reason: 'unreachable' })) & {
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
    const result = yield* decode(evidence);
    const name = target.name;
    if (result._tag === 'Violation' && result.reason === 'witness') {
      reachability.push({ name, evidence, _tag: 'Reached', witness: result.trace });
    } else {
      reachability.push({ name, evidence, _tag: result._tag === 'Passed' ? 'Unreachable' : 'Inconclusive' });
    }
  }
  const report: Report = { ...primary, reachability };
  if (primary._tag === 'Passed') {
    if (reachability.some(r => r._tag === 'Unreachable')) {
      return { ...report, _tag: 'Unreachable', reason: 'unreachable' };
    }
    if (reachability.some(r => r._tag === 'Inconclusive')) {
      return { ...report, _tag: 'Inconclusive', reason: 'incomplete-obligation' };
    }
  }
  return report;
});
