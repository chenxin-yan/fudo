import { canonical, invalid } from '../canonical.ts';
import type { Json, Path } from '../canonical.ts';
import type { Loop } from '../Checker.ts';
import { modelOf, statePath } from '../model/builder.ts';
import type { Built } from '../model/builder.ts';
import { accepts } from '../model/domain.ts';
import { declarations } from '../model/nodes.ts';
import type { Scalar } from '../model/nodes.ts';
import { readField } from '../Schema.ts';
import type { Trace } from '../verification/traces.ts';
import { instanceId } from './identity.ts';
import { array, document, record } from './json.ts';

export interface ModelEvidence {
  readonly format: 'model-evidence/1';
  readonly instanceId: string;
  readonly reason: 'witness' | 'schema' | 'deadlock' | 'temporal' | 'invariant' | 'terminal-overlap';
  /** Each state's scalar values are in this order. Numeric segments are indices, never names. */
  readonly paths: ReadonlyArray<Path>;
  readonly trace: Trace<ReadonlyArray<Scalar>, string>;
  readonly loop: Loop | null;
}

type Source =
  | { readonly witness: Trace<unknown, string> }
  | {
      readonly trace: Trace<unknown, string>;
      readonly reason: Exclude<ModelEvidence['reason'], 'witness'>;
      readonly loop?: Loop;
    };

function columns(built: Built) {
  return modelOf(built)[declarations].states.toSorted((a, b) => (a.name < b.name ? -1 : 1));
}

/** Explicit opt-in: this includes private model state. Omit native checker data and application commands. */
export function modelEvidence(built: Built, source: Source): ModelEvidence {
  const paths = columns(built).map(statePath);
  const steps = 'witness' in source ? source.witness : source.trace;
  const trace = steps.map(step => {
    const state = paths.map(path => path.reduce<unknown>((value, key) => readField(value, key)?.value, step.state));
    return 'action' in step ? { state, action: step.action } : { state };
  });
  return readModelEvidence(
    {
      format: 'model-evidence/1',
      instanceId: instanceId(built),
      reason: 'witness' in source ? 'witness' : source.reason,
      paths,
      trace,
      loop: 'loop' in source ? source.loop : null,
    },
    built,
  );
}

/** Validate evidence shape, not the truth of a witness or counterexample. */
export function readModelEvidence(data: unknown, built: Built): ModelEvidence {
  const raw = record(document(data), [], ['format', 'instanceId', 'reason', 'paths', 'trace', 'loop']);
  if (raw.format !== 'model-evidence/1') {
    invalid(['format'], 'Expected model-evidence/1');
  }
  if (raw.instanceId !== instanceId(built)) {
    invalid(['instanceId'], 'Incompatible model');
  }
  const { reason } = raw;
  if (
    reason !== 'witness' &&
    reason !== 'schema' &&
    reason !== 'invariant' &&
    reason !== 'terminal-overlap' &&
    reason !== 'deadlock' &&
    reason !== 'temporal'
  ) {
    invalid(['reason'], 'Unknown evidence reason');
  }
  const states = columns(built);
  const paths = states.map(statePath);
  if (canonical(raw.paths) !== canonical(paths)) {
    invalid(['paths'], 'Expected the model state paths in order');
  }
  const actions = new Set(modelOf(built)[declarations].actions.map(action => action.name));
  function incoming(value: unknown, path: Path) {
    if (typeof value !== 'string' || !actions.has(value)) {
      invalid(path, 'Unknown model action');
    }
    return value;
  }
  function snapshot(value: Json | undefined, index: number) {
    const path = ['trace', index];
    const { action, state } = record(value, path, index === 0 ? ['state'] : ['state', 'action']);
    if (!Array.isArray(state) || state.length !== states.length) {
      invalid([...path, 'state'], 'Expected one value per state path');
    }
    const values = states.map(({ domain }, column) => {
      const field: unknown = state[column];
      if (
        (typeof field !== 'boolean' && typeof field !== 'string' && typeof field !== 'number') ||
        (reason !== 'schema' && !accepts(domain, field))
      ) {
        invalid([...path, 'state', column], 'Invalid state value');
      }
      return field;
    });
    return { action, state: values };
  }
  if (!array(raw.trace) || !raw.trace.length) {
    invalid(['trace'], 'Expected an initial state');
  }
  const first = snapshot(raw.trace[0], 0);
  const later = raw.trace.slice(1).map((step, i) => {
    const { action, state } = snapshot(step, i + 1);
    return { action: incoming(action, ['trace', i + 1, 'action']), state };
  });
  let loop: Loop | null = null;
  if (reason === 'temporal') {
    if (canonical(raw.loop) === canonical({ _tag: 'Stuttering' })) {
      loop = { _tag: 'Stuttering' };
    } else {
      const edge = record(raw.loop, ['loop'], ['_tag', 'action', 'toIndex']);
      const { toIndex } = edge;
      if (edge._tag !== 'Cycle' || typeof toIndex !== 'number' || toIndex < 0 || toIndex >= raw.trace.length) {
        invalid(['loop'], 'Invalid cycle');
      }
      loop = { _tag: 'Cycle', action: incoming(edge.action, ['loop', 'action']), toIndex };
    }
  } else if (raw.loop !== null) {
    invalid(['loop'], 'Only temporal traces contain loops');
  }
  return {
    format: raw.format,
    instanceId: raw.instanceId,
    paths,
    reason,
    trace: [{ state: first.state }, ...later],
    loop,
  };
}
