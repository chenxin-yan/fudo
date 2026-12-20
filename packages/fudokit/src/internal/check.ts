import { Array as Arr, Effect } from 'effect';

import { checkQuery, CheckerError } from '../Checker.ts';
import type { Checker, CheckOptions, Finding, Observation, Step } from '../Checker.ts';
import { compile } from './compile.ts';
import type { InvalidModel } from './domain.ts';
import { declarations } from './model.ts';
import type { Model } from './model.ts';

export type Reachability = Observation & { readonly name: string } & (
    | { readonly _tag: 'Reached'; readonly witness: ReadonlyArray<Step> }
    | { readonly _tag: 'Unreachable' }
    | { readonly _tag: 'Inconclusive'; readonly stop: Exclude<Finding, { readonly _tag: 'Passed' }> }
  );

type Summary =
  | Finding
  | (Observation &
      (
        | {
            readonly _tag: 'Unreachable';
            readonly reason: 'unreachable';
            readonly targets: Arr.NonEmptyReadonlyArray<string>;
          }
        | { readonly _tag: 'Inconclusive'; readonly reason: 'incomplete-obligation'; readonly name: string }
      ));

export type Report = Summary & {
  readonly safety: Finding;
  readonly reachability: ReadonlyArray<Reachability>;
};

// Copy only the common fields: extra keys break consumers narrowing the summary with 'in'.
function observation({ evidence, scope, initialStates, generatedStates, distinctStates }: Observation): Observation {
  return { evidence, scope, initialStates, generatedStates, distinctStates };
}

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
  const runs = { safety, reachability };
  if (safety._tag === 'Passed') {
    const misses = reachability.filter(r => r._tag === 'Unreachable');
    if (Arr.isArrayNonEmpty(misses)) {
      return {
        ...observation(misses[0]),
        ...runs,
        _tag: 'Unreachable',
        reason: 'unreachable',
        targets: Arr.map(misses, r => r.name),
      };
    }
    const incomplete = reachability.find(r => r._tag === 'Inconclusive');
    if (incomplete) {
      return {
        ...observation(incomplete),
        name: incomplete.name,
        ...runs,
        _tag: 'Inconclusive',
        reason: 'incomplete-obligation',
      };
    }
  }
  return { ...safety, ...runs };
});
