import { isDeepStrictEqual } from 'node:util';

import { CheckerError } from '../Checker.ts';
import type { Loop, QueryResult, Step } from '../Checker.ts';
import type { Scalar } from '../model/nodes.ts';
import type { TlcEvidence } from './evidence.ts';

type Snapshot = [number, Record<string, Scalar>];
type Edge = [Snapshot, { name: string }, Snapshot];

function isRecord(value: unknown): value is object {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSnapshot(value: unknown): value is Snapshot {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    Number.isSafeInteger(value[0]) &&
    isRecord(value[1]) &&
    Object.values(value[1]).every(
      field => typeof field === 'string' || typeof field === 'boolean' || Number.isSafeInteger(field),
    )
  );
}

function isEdge(value: unknown): value is Edge {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    isSnapshot(value[0]) &&
    isRecord(value[1]) &&
    'name' in value[1] &&
    typeof value[1].name === 'string' &&
    isSnapshot(value[2])
  );
}

function parseTrace(trace: string | undefined) {
  let data: unknown;
  try {
    data = JSON.parse(trace ?? '');
  } catch {
    throw new CheckerError({ message: 'Invalid TLC trace JSON' });
  }
  if (
    !isRecord(data) ||
    !('counterexample' in data) ||
    !isRecord(data.counterexample) ||
    !('state' in data.counterexample) ||
    !('action' in data.counterexample)
  ) {
    throw new CheckerError({ message: 'Invalid TLC trace: missing counterexample' });
  }
  const { state, action } = data.counterexample;
  if (
    !Array.isArray(state) ||
    !state.length ||
    !state.every(isSnapshot) ||
    !Array.isArray(action) ||
    !action.every(isEdge)
  ) {
    throw new CheckerError({ message: 'Invalid TLC trace: expected states and transitions' });
  }
  return { state, action };
}

function lookup(names: Record<string, string>, id: string) {
  return Object.hasOwn(names, id) ? names[id] : undefined;
}

function readTrace(evidence: TlcEvidence, loop?: Loop): Array<Step> {
  const { names } = evidence.artifacts;
  const { state: snapshots, action: edges } = parseTrace(evidence.trace);
  if (edges.length !== snapshots.length - (loop ? 0 : 1)) {
    throw new CheckerError({ message: 'Unexpected number of TLC trace actions' });
  }
  if (loop) {
    const closing = edges.at(-1);
    const target = loop._tag === 'Cycle' ? snapshots[loop.toIndex] : snapshots.at(-1);
    if (
      !closing ||
      !isDeepStrictEqual(closing[0], snapshots.at(-1)) ||
      !isDeepStrictEqual(closing[2], target) ||
      (loop._tag === 'Cycle' && lookup(names.actions, closing[1].name) !== loop.action)
    ) {
      throw new CheckerError({ message: 'Invalid TLC liveness loop' });
    }
  }

  const steps: Array<Step> = [];
  const fields = Object.entries(names.states);
  for (const [index, [id, raw]] of snapshots.entries()) {
    if (Object.keys(raw).length !== fields.length) {
      throw new CheckerError({ message: 'TLC trace fields do not match the model' });
    }
    if (id !== index + 1) {
      throw new CheckerError({ message: 'Unexpected TLC trace order' });
    }
    const entries: Array<[string, Scalar]> = [];
    for (const [key, name] of fields) {
      const value = Object.hasOwn(raw, key) ? raw[key] : undefined;
      const decoded = typeof value === 'string' ? lookup(names.strings, value) : value;
      if (decoded === undefined) {
        throw new CheckerError({ message: 'Missing TLC value for ' + name });
      }
      entries.push([name, decoded]);
    }
    const state = Object.fromEntries(entries);
    if (index === 0) {
      steps.push({ state });
      continue;
    }
    const edge = edges[index - 1];
    const action = edge && lookup(names.actions, edge[1].name);
    if (
      !edge ||
      action === undefined ||
      !isDeepStrictEqual(edge[0], snapshots[index - 1]) ||
      !isDeepStrictEqual(edge[2], snapshots[index])
    ) {
      throw new CheckerError({ message: 'Missing or unknown TLC trace action' });
    }
    steps.push({ state, action });
  }
  return steps;
}

function count(digits?: string) {
  return digits === undefined ? undefined : Number(digits.replaceAll(',', ''));
}

export function decode(evidence: TlcEvidence): QueryResult {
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
  if (!evidence.checker.version?.startsWith('TLC2 Version ')) {
    throw new CheckerError({
      message: 'Missing or unrecognized TLC version. Check your TLC JAR and Java installation.',
    });
  }
  const error = messages.find(message => message.severity === 1 || message.severity === 2);
  if (find(2186)) {
    if (status === 0 && !error && find(2193)) {
      return { ...observation, _tag: 'Completed' };
    }
    if (status === 13 && error?.code === 2116 && artifacts.temporal !== undefined) {
      // TLC's JSON stuttering self-edge can repeat the last application action.
      const markers = messages.filter(message => message.code === 2218 || message.code === 2122);
      const [marker] = markers;
      if (!marker || markers.length !== 1) {
        throw new CheckerError({ message: 'Expected exactly one TLC loop marker' });
      }
      let loop: Loop;
      if (marker.code === 2218) {
        loop = { _tag: 'Stuttering' };
      } else {
        const back = marker.text.match(/^(\d+): Back to state: <(\w+) /u);
        const action = back?.[2] && lookup(artifacts.names.actions, back[2]);
        if (action === undefined) {
          throw new CheckerError({ message: 'Missing or invalid TLC liveness loop' });
        }
        loop = { _tag: 'Cycle', toIndex: Number(back?.[1]) - 1, action };
      }
      const trace = readTrace(evidence, loop);
      if (loop._tag === 'Stuttering' && marker.text.trim() !== `${trace.length + 1}: Stuttering`) {
        throw new CheckerError({ message: 'Invalid TLC stuttering position' });
      }
      return { ...observation, _tag: 'ViolatedProgress', trace, loop };
    }
    if (status === 11 && error?.code === 2114) {
      return { ...observation, _tag: 'Deadlock', reason: 'deadlock', trace: readTrace(evidence) };
    }
    if (status === 12 && (error?.code === 2107 || error?.code === 2110)) {
      const id = error.text.match(/^Invariant (\w+) is violated/u)?.[1];
      if (id) {
        return { ...observation, _tag: 'ViolatedInvariant', id, trace: readTrace(evidence) };
      }
    }
  }
  throw new CheckerError({
    message:
      'TLC failed (exit ' +
      String(status) +
      '): ' +
      (error?.text ?? (evidence.checker.jvm || 'missing completion evidence')),
  });
}
