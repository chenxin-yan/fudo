import { Array as Arr } from 'effect';

import type { Loop, QueryObservation, Step } from '../Checker.ts';
import type { Artifacts } from '../tla/compile.ts';

export type Finding = QueryObservation &
  (
    | { readonly _tag: 'Passed'; readonly reason: 'complete' }
    | {
        readonly _tag: 'Violation';
        readonly reason: 'temporal';
        readonly property: string;
        readonly trace: ReadonlyArray<Step>;
        readonly loop: Loop;
      }
    | {
        readonly _tag: 'Violation';
        readonly reason: 'schema';
        readonly property: 'TypeOK';
        readonly trace: ReadonlyArray<Step>;
      }
    | {
        readonly _tag: 'Violation';
        readonly reason: 'terminal-overlap';
        readonly property: 'terminal';
        readonly trace: ReadonlyArray<Step>;
      }
    | {
        readonly _tag: 'Violation';
        readonly reason: 'invariant';
        readonly property: string;
        readonly trace: ReadonlyArray<Step>;
      }
    | { readonly _tag: 'Deadlock'; readonly reason: 'deadlock'; readonly trace: ReadonlyArray<Step> }
    | { readonly _tag: 'Inconclusive'; readonly reason: 'timeout' }
  );

export type Reachability = QueryObservation & { readonly name: string } & (
    | { readonly _tag: 'Reached'; readonly witness: ReadonlyArray<Step> }
    | { readonly _tag: 'Unreachable' }
    | { readonly _tag: 'Inconclusive'; readonly stop: Exclude<Finding, { readonly _tag: 'Passed' }> }
  );

export type Progress = Finding & { readonly name: string; readonly fairness: Artifacts['fairness'] };

type Summary =
  | Finding
  | (QueryObservation &
      (
        | {
            readonly _tag: 'Unreachable';
            readonly reason: 'unreachable';
            readonly targets: Arr.NonEmptyReadonlyArray<string>;
          }
        | {
            readonly _tag: 'Inconclusive';
            readonly reason: 'incomplete-obligation';
            readonly name: string;
            readonly kind: 'reachability' | 'progress';
          }
      ));

export type Report = Summary & {
  readonly safety: Finding;
  readonly progress: ReadonlyArray<Progress>;
  readonly reachability: ReadonlyArray<Reachability>;
};

// Copy only the common fields: extra keys break consumers narrowing the summary with 'in'.
export function observation({
  evidence,
  scope,
  initialStates,
  generatedStates,
  distinctStates,
}: QueryObservation): QueryObservation {
  return { evidence, scope, initialStates, generatedStates, distinctStates };
}

// Only the deciding run supplies the summary's evidence. Keep the independent runs for replay.
export function makeReport(
  safety: Finding,
  reachability: ReadonlyArray<Reachability>,
  progress: ReadonlyArray<Progress>,
): Report {
  const runs = { safety, reachability, progress };
  if (safety._tag === 'Violation' || safety._tag === 'Deadlock') {
    return { ...safety, ...runs };
  }
  const failed = progress.find(run => run._tag === 'Violation' || run._tag === 'Deadlock');
  if (failed) {
    // The individual progress entry owns name and fairness, not the summary.
    const { name: _name, fairness: _fairness, ...finding } = failed;
    return { ...finding, ...runs };
  }
  if (safety._tag === 'Inconclusive') {
    return { ...safety, ...runs };
  }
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
  for (const kind of ['reachability', 'progress'] as const) {
    const incomplete = runs[kind].find(r => r._tag === 'Inconclusive');
    if (incomplete) {
      return {
        ...observation(incomplete),
        name: incomplete.name,
        ...runs,
        _tag: 'Inconclusive',
        reason: 'incomplete-obligation',
        kind,
      };
    }
  }
  return { ...safety, ...runs };
}
