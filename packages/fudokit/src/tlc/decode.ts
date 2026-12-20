import { Effect, Schema } from 'effect';

import { CheckerError } from '../Checker.ts';
import type { QueryResult, Step } from '../Checker.ts';
import type { Scalar } from '../model/nodes.ts';
import type { TlcEvidence } from './evidence.ts';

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

const readTrace = Effect.fnUntraced(function* (evidence: TlcEvidence) {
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

function count(digits?: string) {
  return digits === undefined ? undefined : Number(digits.replaceAll(',', ''));
}

export const decode = Effect.fnUntraced(function* (evidence: TlcEvidence): Effect.fn.Return<QueryResult, CheckerError> {
  const { messages, status, artifacts } = evidence;
  const find = (code: number) => messages.find(message => message.code === code)?.text;
  const initialStates = count(
    find(2190)?.match(/([\d,]+) distinct state/u)?.[1] ?? find(2191)?.match(/with ([\d,]+) of them distinct/u)?.[1],
  );
  const stats = find(2199)?.match(/([\d,]+) states generated, ([\d,]+) distinct states found/u);
  const observation = {
    evidence,
    scope: 'finite-instance' as const,
    initialStates,
    generatedStates: count(stats?.[1]),
    distinctStates: count(stats?.[2]),
  };
  if (evidence.timedOut) {
    return { ...observation, _tag: 'Inconclusive', reason: 'timeout' };
  }
  const error = messages.find(message => message.severity === 1 || message.severity === 2);
  if (find(2186)) {
    if (status === 0 && !error && find(2193)) {
      return { ...observation, _tag: 'Completed' };
    }
    if (status === 13 && error?.code === 2116 && artifacts.temporal !== undefined) {
      const trace = yield* readTrace(evidence);
      const result = {
        ...observation,
        _tag: 'ViolatedProgress',
        trace,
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
      if (id) {
        return { ...observation, _tag: 'ViolatedInvariant', id, trace: yield* readTrace(evidence) };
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
