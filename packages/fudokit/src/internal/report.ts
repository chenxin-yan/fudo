import { Effect, Schema } from 'effect';

import { InvalidModel } from './domain.ts';
import type { Scalar } from './model.ts';
import { CheckerError } from './runner.ts';
import type { Evidence } from './runner.ts';

const snapshot = Schema.Tuple([
  Schema.Int,
  Schema.Record(Schema.String, Schema.Union([Schema.Int, Schema.String, Schema.Boolean])),
]);
const traceSchema = Schema.fromJsonString(
  Schema.Struct({
    counterexample: Schema.Struct({
      state: Schema.NonEmptyArray(snapshot),
      action: Schema.Array(Schema.Tuple([snapshot, Schema.Struct({ name: Schema.String }), snapshot])),
    }),
  }),
);

export type Loop =
  | { readonly _tag: 'Stuttering' }
  | { readonly _tag: 'Cycle'; readonly toIndex: number; readonly action: string };

export interface Step {
  readonly action?: string;
  readonly state: Readonly<Record<string, Scalar>>;
}

const readTrace = Effect.fnUntraced(function* (evidence: Evidence) {
  const { names } = evidence.artifacts;
  const { counterexample } = yield* Schema.decodeUnknownEffect(traceSchema)(evidence.trace).pipe(
    Effect.mapError(cause => new CheckerError({ message: 'Invalid TLC trace: ' + cause.message })),
  );
  const steps: Array<Step> = [];
  for (const [index, [id, raw]] of counterexample.state.entries()) {
    if (id !== index + 1) {
      return yield* new CheckerError({ message: 'Unexpected TLC trace order' });
    }
    const entries: Array<[string, Scalar]> = [];
    for (const [key, name] of Object.entries(names.states)) {
      const value = raw[key];
      const decoded = typeof value === 'string' ? names.strings[value] : value;
      if (decoded === undefined) {
        return yield* new CheckerError({ message: 'Missing TLC value for ' + name });
      }
      entries.push([name, decoded]);
    }
    const state = Object.fromEntries(entries);
    if (index === 0) {
      steps.push({ state });
      continue;
    }
    const edge = counterexample.action[index - 1];
    const action = edge && names.actions[edge[1].name];
    if (!edge || edge[0][0] !== index || edge[2][0] !== id || action === undefined) {
      return yield* new CheckerError({ message: 'Missing or unknown TLC trace action' });
    }
    steps.push({ state, action });
  }
  return steps;
});

export interface Observation {
  readonly evidence: Evidence;
  readonly initialStates: number | undefined;
  readonly distinctStates: number | undefined;
  readonly generatedStates: number | undefined;
  readonly scope: 'finite-instance';
}

export type Finding = Observation &
  (
    | { readonly _tag: 'Passed'; readonly reason: 'complete' }
    | {
        readonly _tag: 'Violation';
        readonly reason: 'invariant' | 'schema' | 'terminal-overlap';
        readonly property: string;
        readonly trace: ReadonlyArray<Step>;
      }
    | {
        readonly _tag: 'Violation';
        readonly reason: 'temporal';
        readonly property: string;
        readonly trace: ReadonlyArray<Step>;
        readonly loop: Loop;
      }
    | { readonly _tag: 'Deadlock'; readonly reason: 'deadlock'; readonly trace: ReadonlyArray<Step> }
    | { readonly _tag: 'Inconclusive'; readonly reason: 'timeout' | 'incomplete-obligation' }
  );

function count(digits?: string) {
  return digits === undefined ? undefined : Number(digits.replaceAll(',', ''));
}

interface Witness {
  readonly _tag: 'Witness';
  readonly trace: ReadonlyArray<Step>;
}

export const decodeSearch = Effect.fnUntraced(function* (
  evidence: Evidence,
): Effect.fn.Return<Finding | Witness, CheckerError | InvalidModel> {
  const { messages, status, artifacts } = evidence;
  const find = (code: number) => messages.find(message => message.code === code)?.text;
  const initialStates = count(
    find(2190)?.match(/([\d,]+) distinct state/u)?.[1] ?? find(2191)?.match(/with ([\d,]+) of them distinct/u)?.[1],
  );
  const stats = find(2199)?.match(/([\d,]+) states generated, ([\d,]+) distinct states found/u);
  const observation: Observation = {
    evidence,
    scope: 'finite-instance',
    initialStates,
    generatedStates: count(stats?.[1]),
    distinctStates: count(stats?.[2]),
  };
  if (initialStates === 0) {
    return yield* new InvalidModel({ path: 'init', message: 'Initial conditions admit no states' });
  }
  if (evidence.timedOut) {
    return { ...observation, _tag: 'Inconclusive', reason: 'timeout' };
  }
  const error = messages.find(message => message.severity === 1 || message.severity === 2);
  if (find(2186)) {
    if (status === 0 && !error && find(2193) && initialStates && observation.distinctStates) {
      return { ...observation, _tag: 'Passed', reason: 'complete' };
    }
    if (status === 13 && error?.code === 2116 && artifacts.temporal !== undefined) {
      const trace = yield* readTrace(evidence);
      const result = {
        ...observation,
        _tag: 'Violation',
        reason: 'temporal',
        trace,
        property: artifacts.temporal,
      } as const;
      // TLC's JSON stuttering self-edge can repeat the last application action.
      if (find(2218)) {
        return { ...result, loop: { _tag: 'Stuttering' } };
      }
      const back = find(2122)?.match(/^(\d+): Back to state: <(\w+) /u);
      const toIndex = Number(back?.[1]) - 1;
      const action = back?.[2] && artifacts.names.actions[back[2]];
      if (action !== undefined && toIndex >= 0 && toIndex < trace.length) {
        return { ...result, loop: { _tag: 'Cycle', toIndex, action } };
      }
      return yield* new CheckerError({ message: 'Missing or invalid TLC liveness loop' });
    }
    if (status === 11 && error?.code === 2114) {
      return { ...observation, _tag: 'Deadlock', reason: 'deadlock', trace: yield* readTrace(evidence) };
    }
    if (status === 12 && (error?.code === 2107 || error?.code === 2110)) {
      const id = error.text.match(/^Invariant (\w+) is violated/u)?.[1];
      if (id === 'TerminalIsIdle') {
        return {
          ...observation,
          _tag: 'Violation',
          reason: 'terminal-overlap',
          property: 'terminal',
          trace: yield* readTrace(evidence),
        };
      }
      if (id === 'NoWitness' && artifacts.names.invariants.NoWitness !== undefined) {
        return { _tag: 'Witness', trace: yield* readTrace(evidence) };
      }
      const property = id === 'TypeOK' ? 'TypeOK' : id && artifacts.names.invariants[id];
      if (property !== undefined) {
        return {
          ...observation,
          _tag: 'Violation',
          reason: id === 'TypeOK' ? 'schema' : 'invariant',
          property,
          trace: yield* readTrace(evidence),
        };
      }
    }
  }
  return yield* new CheckerError({
    message:
      'TLC failed (exit ' +
      String(status) +
      '): ' +
      (error?.text ?? (evidence.checker.jvm || 'missing completion evidence')),
  });
});

export const decode = Effect.fnUntraced(function* (evidence: Evidence) {
  const result = yield* decodeSearch(evidence);
  if (result._tag === 'Witness') {
    return yield* new CheckerError({ message: 'Unexpected witness outside a reachability search' });
  }
  return result;
});
