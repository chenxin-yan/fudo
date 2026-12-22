import { CheckerError } from '../Checker.ts';
import type { Step } from '../Checker.ts';
import type { Model } from '../model/nodes.ts';
import type { Boundary } from '../model/projection.ts';
import { InputError } from '../Schema.ts';
import { checkQuery } from '../verification/check.ts';
import type { RunOptions } from '../verification/check.ts';
import type { Reachability } from '../verification/report.ts';
import { traceReader } from '../verification/traces.ts';
import { generationQuery, selected } from './generation-query.ts';
import type { Choice } from './generation-query.ts';
import type { Bounds, Capabilities, Input, Search } from './types.ts';
import { canonical } from './wire.ts';

type Sequence = ReadonlyArray<Input>;

export interface Generation {
  readonly _tag: 'Complete' | 'Incomplete' | 'Inconclusive';
  readonly strategy: 'bounded';
  readonly bounds: Bounds;
  readonly sequences: ReadonlyArray<Sequence>;
  readonly gaps: ReadonlyArray<string>;
  readonly seeds: ReadonlyArray<{ readonly target: string; readonly sequence: Sequence }>;
  readonly searches: ReadonlyArray<Search>;
  readonly controls: ReadonlyArray<{
    readonly name: string;
    readonly required: boolean;
    readonly supported: boolean;
    /** Reachability within the requested bounds and end filter, not observed application behavior. */
    readonly reachable: boolean | undefined;
  }>;
}

function validate(bounds: Bounds, boundary: Boundary) {
  for (const key of ['maxCommands', 'maxCases'] as const) {
    if (!Number.isSafeInteger(bounds[key]) || bounds[key] < 1) {
      throw new InputError([{ path: ['generate', key], message: 'Expected a positive safe integer' }]);
    }
  }
  if (bounds.maxCommands > 2_147_483_647) {
    throw new InputError([{ path: ['generate', 'maxCommands'], message: 'Exceeds the checker integer range' }]);
  }
  const outcomes = new Set(
    Object.entries(boundary.outcomes).flatMap(([name, list]) => (list === 'atomic' ? [name] : list)),
  );
  const { endOn } = bounds;
  if (
    endOn !== undefined &&
    (!Array.isArray(endOn) || !endOn.length || endOn.some((name: string) => !outcomes.has(name)))
  ) {
    throw new InputError([{ path: ['generate', 'endOn'], message: 'Expected a nonempty list of projected outcomes' }]);
  }
}

function domain(boundary: Boundary, capabilities: Capabilities) {
  const choices = new Map<string, Choice>();
  const controls = Object.entries(capabilities.controls ?? {});
  for (const [name, list] of Object.entries(boundary.outcomes)) {
    const outcomes = list === 'atomic' ? [name] : list;
    const applicable = controls.filter(([, control]) => control.command === name);
    // A control's aim narrows only the controlled step. The same outcome can occur spontaneously.
    const requests = boundary.payloads.includes(name)
      ? capabilities.inputs?.[name]?.map(payload => ({ name, payload }))
      : [{ name }];
    if (!requests?.length) {
      throw new InputError([{ path: ['inputs', name], message: 'Missing wire choices for command' }]);
    }
    for (const command of requests) {
      const input = { command, control: null };
      const key = canonical(input);
      choices.set(key, { input, key, outcomes });
      for (const [control, { attempts, aim }] of applicable) {
        const controlled = { command, control };
        const id = canonical(controlled);
        choices.set(id, { input: controlled, key: id, attempts, outcomes: aim === undefined ? outcomes : [aim] });
      }
    }
  }
  return [...choices.values()];
}

// Project action order only. The checker, not this mapping, decides which transitions are enabled.
// A named witness has no wire inputs of its own; choose a compatible declared value for each step.
function project(
  trace: ReadonlyArray<Step>,
  boundary: Boundary,
  choices: ReadonlyArray<Choice>,
  bounds: Bounds,
  seed: boolean,
) {
  const sequence: Array<Choice> = [];
  let request: Step | undefined;
  let last: string | undefined;
  for (const step of trace.slice(1)) {
    const { action } = step;
    if (action === undefined) {
      return;
    }
    if (boundary.hidden.includes(action)) {
      continue;
    }
    if (Object.hasOwn(boundary.outcomes, action)) {
      if (request || sequence.length >= bounds.maxCommands) {
        return;
      }
      request = step;
      if (boundary.outcomes[action] !== 'atomic') {
        continue;
      }
    }
    if (!request) {
      return;
    }
    const { action: name, state } = request;
    const option = choices.find(
      c =>
        c.input.command.name === name &&
        c.outcomes.includes(action) &&
        (!c.attempts || c.attempts.includes(sequence.length + 1)) &&
        (seed || c.key === state[selected]),
    );
    if (!option) {
      return;
    }
    sequence.push(option);
    last = action;
    request = undefined;
  }
  if (!request && last !== undefined && (!bounds.endOn || bounds.endOn.includes(last))) {
    return sequence;
  }
}

export async function generateCases(
  model: Model,
  boundary: Boundary,
  capabilities: Capabilities,
  bounds: Bounds,
  { checker, ...options }: RunOptions,
  witnesses: ReadonlyArray<Reachability>,
): Promise<Generation> {
  validate(bounds, boundary);
  const choices = domain(boundary, capabilities);
  const seen = new Map<string, ReadonlyArray<Choice>>();
  const seeds = [];
  const searches: Array<Search> = [];
  const { trace } = traceReader(model);
  const gaps = [];
  for (const target of witnesses) {
    if (target._tag === 'Reached') {
      const projected = project(target.witness, boundary, choices, bounds, true);
      if (projected) {
        const sequence = projected.map(c => c.input);
        seeds.push({ target: target.name, sequence });
        seen.set(canonical(sequence), projected);
      }
    }
  }

  // A full budget is not proof of truncation. Search for one more distinct sequence.
  while (seen.size <= bounds.maxCases) {
    const query = generationQuery(model, boundary, choices, bounds, [...seen.values()]);
    const result = await checkQuery(query, checker, options);
    if (result._tag === 'Violation' || result._tag === 'Deadlock') {
      throw new CheckerError({ message: 'Unexpected finding in generation monitor: ' + result.reason });
    }
    if (result._tag !== 'Witness') {
      searches.push(result);
      break;
    }
    const projected = project(result.trace, boundary, choices, bounds, false);
    const key = projected && canonical(projected.map(c => c.input));
    if (!projected || !key || seen.has(key)) {
      throw new CheckerError({ message: 'Invalid or repeated generation witness' });
    }
    // Keep the original query evidence but expose only the model's scoped state, not monitor registers.
    const steps = result.trace.map(step => ({
      ...step,
      state: Object.fromEntries(Object.entries(step.state).filter(([key]) => !key.startsWith('.'))),
    }));
    searches.push({ ...result, trace: trace(steps) });
    seen.set(key, projected);
  }

  const exhausted = searches.at(-1)?._tag === 'Passed';
  const truncated = seen.size > bounds.maxCases;
  if (truncated) {
    gaps.push('More distinct input sequences than maxCases');
  } else if (!exhausted) {
    gaps.push('Generation search stopped before completion');
  } else if (!seen.size) {
    gaps.push('No completed input sequence within the requested bounds');
  }
  const supported = new Set(capabilities.supportedControls);
  const controls = Object.entries(capabilities.controls ?? {}).map(([name, { required = true }]) => {
    const found = seen.values().some(sequence => sequence.some(c => c.input.control === name));
    if (!supported.has(name) && (required || found)) {
      gaps.push(`Unsupported control: ${name}`);
    }
    if (required && !found && exhausted) {
      gaps.push(`Required control unreachable within the requested bounds: ${name}`);
    }
    return { name, required, supported: supported.has(name), reachable: found || exhausted ? found : undefined };
  });
  // A partial search has no canonical first page. Preserve its native evidence,
  // but don't publish a checker-order-dependent selection as executable inputs.
  const sequences = (exhausted ? [...seen] : [])
    .filter(([, steps]) => steps.every(c => c.input.control === null || supported.has(c.input.control)))
    .sort(([a, left], [b, right]) => left.length - right.length || (a < b ? -1 : a > b ? 1 : 0))
    .map(([, steps]) => steps.map(c => c.input));
  return {
    _tag: !exhausted && !truncated ? 'Inconclusive' : gaps.length ? 'Incomplete' : 'Complete',
    strategy: 'bounded',
    bounds,
    sequences,
    gaps,
    seeds,
    searches,
    controls,
  };
}
