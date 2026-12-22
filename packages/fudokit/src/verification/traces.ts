import { CheckerError } from '../Checker.ts';
import type { Loop, Step } from '../Checker.ts';
import { statePath } from '../model/builder.ts';
import { accepts } from '../model/domain.ts';
import { declarations } from '../model/nodes.ts';
import type { Fairness, Model, Scalar, StateNode } from '../model/nodes.ts';
import type { Finding, Reachability, Report as Untyped } from './report.ts';

// TypeOK counterexamples have the same keys, but not necessarily the declared domains.
type Unchecked<S> = S extends Scalar ? Scalar : S extends object ? { readonly [K in keyof S]: Unchecked<S[K]> } : S;

export type Trace<S, A extends string> = readonly [
  { readonly state: S; readonly action?: never },
  ...Array<{ readonly state: S; readonly action: A }>,
];

type Paths<R, S, A extends string> = {
  [K in keyof R]: K extends 'trace' | 'witness'
    ? Trace<R extends { reason: 'schema' } ? Unchecked<S> : S, A>
    : K extends 'loop'
      ? Extract<Loop, { _tag: 'Stuttering' }> | (Extract<Loop, { _tag: 'Cycle' }> & { readonly action: A })
      : K extends 'stop'
        ? Paths<R[K], S, A>
        : R[K];
};

type Summary<R> = R extends unknown ? Omit<R, 'safety' | 'reachability' | 'progress'> : never;
export type Report<S, A extends string> = Paths<Summary<Untyped>, S, A> & {
  readonly safety: Paths<Finding, S, A>;
  readonly reachability: ReadonlyArray<Paths<Reachability, S, A>>;
  readonly progress: ReadonlyArray<
    Paths<Finding, S, A> & {
      readonly name: string;
      readonly fairness: ReadonlyArray<{ readonly action: A; readonly kind: Fairness }>;
    }
  >;
};

function malformed(message: string): never {
  throw new CheckerError({ message: `Malformed checker evidence: ${message}` });
}

type Field = { node: StateNode; path: ReadonlyArray<string | number> };
type Value = Scalar | ReadonlyArray<Value> | { readonly [key: string]: Value };
type Decoder = (values: Step['state'], unchecked: boolean) => Value;

function leaf({ name, domain }: StateNode): Decoder {
  return (values, unchecked) => {
    const value = values[name];
    if (
      !Object.hasOwn(values, name) ||
      value === undefined ||
      !(typeof value === 'string' || typeof value === 'boolean' || Number.isSafeInteger(value)) ||
      (!unchecked && !accepts(domain, value))
    ) {
      malformed(`invalid state field ${name}`);
    }
    return value;
  };
}

// Compile the builder's paths once. Only declarations determine the shape; provider
// keys are flat identities, never instructions for traversing the output object.
function decoder(fields: Array<Field>, depth = 0): Decoder {
  const entries: Array<[string, Decoder]> = [];
  const items: Array<Decoder> = [];
  for (const [key, group] of Map.groupBy(fields, field => field.path[depth])) {
    const [field] = group;
    if (!field || key === undefined) {
      malformed('missing state path');
    }
    const read = field.path.length === depth + 1 ? leaf(field.node) : decoder(group, depth + 1);
    if (typeof key === 'number') {
      items[key] = read;
    } else {
      entries.push([key, read]);
    }
  }
  if (items.length) {
    return (values, unchecked) => Object.freeze(items.map(read => read(values, unchecked)));
  }
  return (values, unchecked) => {
    const state = Object.fromEntries(entries.map(([key, read]) => [key, read(values, unchecked)] as const));
    // An absent optional mount must read as absent even if named toString or constructor.
    Object.setPrototypeOf(state, null);
    return Object.freeze(state);
  };
}

function nonempty(steps: ReadonlyArray<Step>): steps is readonly [Step, ...Array<Step>] {
  return Array.isArray(steps) && steps.length > 0 && Object.hasOwn(steps, 0);
}

export function traceReader(model: Model) {
  const { states, actions } = model[declarations];
  const names = new Set(actions.map(action => action.name));
  const read = decoder(states.map(node => ({ node, path: statePath(node) })));

  function snapshot(step: Step | undefined, index: number, unchecked: boolean) {
    const state = step?.state;
    if (!step || typeof step !== 'object' || !state || typeof state !== 'object' || Array.isArray(state)) {
      malformed(`missing state at step ${index}`);
    }
    if (Object.keys(state).length !== states.length) {
      malformed(`wrong state size at step ${index}`);
    }
    return read(state, unchecked);
  }

  function trace(steps: ReadonlyArray<Step>, unchecked = false): Trace<unknown, string> {
    if (!nonempty(steps)) {
      malformed('empty trace');
    }
    const first = steps[0];
    const initial = snapshot(first, 0, unchecked);
    if ('action' in first) {
      malformed('unexpected action at step 0');
    }
    const rest = [];
    for (let i = 1; i < steps.length; i++) {
      const step = steps[i];
      const state = snapshot(step, i, unchecked);
      const action = step?.action;
      if (action === undefined || !names.has(action)) {
        malformed(`missing or unknown action at step ${i}`);
      }
      rest.push(Object.freeze({ state, action }));
    }
    return Object.freeze([Object.freeze({ state: initial }), ...rest] as const);
  }

  return { trace, names };
}

// The builder erases S and A from Model. Recover them only after checking every
// occurrence against the declarations of that same instance.
export function typed<S, A extends string>(model: Model, report: Untyped): Report<S, A>;
export function typed(model: Model, report: Untyped): Report<unknown, string> {
  const { actions } = model[declarations];
  const { trace, names } = traceReader(model);
  function loop(edge: Loop, length: number): Loop {
    if (edge?._tag === 'Stuttering' && !('action' in edge) && !('toIndex' in edge)) {
      return { _tag: 'Stuttering' };
    }
    if (edge?._tag !== 'Cycle') {
      malformed('invalid loop');
    }
    const { action, toIndex } = edge;
    if (!names.has(action) || !Number.isSafeInteger(toIndex) || toIndex < 0 || toIndex >= length) {
      malformed('invalid cycle');
    }
    return { _tag: 'Cycle', action, toIndex };
  }

  // makeReport shares the deciding run's path with the summary. Keep one
  // snapshot of that counterexample, including when it is very long.
  const decisive =
    report._tag === 'Violation' || report._tag === 'Deadlock'
      ? { source: report.trace, reason: report.reason, path: trace(report.trace, report.reason === 'schema') }
      : undefined;
  function failure(result: Exclude<Finding, { _tag: 'Passed' }>) {
    if (result._tag === 'Inconclusive') {
      return result;
    }
    const path =
      decisive && decisive.source === result.trace && decisive.reason === result.reason
        ? decisive.path
        : trace(result.trace, result.reason === 'schema');
    if (result.reason === 'temporal') {
      return { ...result, trace: path, loop: loop(result.loop, path.length) };
    }
    return { ...result, trace: path };
  }

  const safety = report.safety._tag === 'Passed' ? report.safety : failure(report.safety);
  const reachability = report.reachability.map(run => {
    if (run._tag === 'Reached') {
      return { ...run, witness: trace(run.witness) };
    }
    if (run._tag === 'Inconclusive') {
      return { ...run, stop: failure(run.stop) };
    }
    return run;
  });
  const fair = actions.filter(action => action.fairness !== undefined);
  const progress = report.progress.map(run => {
    if (!Array.isArray(run.fairness) || run.fairness.length !== fair.length) {
      malformed('missing or extra fairness assumption');
    }
    const fairness = fair.map(({ name, fairness: kind }, index) => {
      const entry = run.fairness[index];
      if (!entry || entry.action !== name || entry.kind !== kind) {
        malformed(`invalid fairness for ${name}`);
      }
      return { action: name, kind: entry.kind };
    });
    return { ...(run._tag === 'Passed' ? run : failure(run)), fairness, name: run.name };
  });
  const summary = report._tag === 'Deadlock' || report._tag === 'Violation' ? failure(report) : report;
  return { ...summary, safety, reachability, progress };
}
