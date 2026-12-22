import { canonical, invalid } from '../canonical.ts';
import type { Path } from '../canonical.ts';
import { literalError } from '../model/domain.ts';
import type { Boundary } from '../model/projection.ts';
import { decodeWithSignal, InputError } from '../Schema.ts';
import { scenarioId } from './identity.ts';
import { array, document, record } from './json.ts';
import type { Attempt, History, Identity, Input, Observation, Prepared, Request, Scenario } from './types.ts';

export { canonical } from '../canonical.ts';
export { identity, scenarioId } from './identity.ts';
export { parse } from './json.ts';
export { modelEvidence, readModelEvidence } from './model-evidence.ts';
export type { ModelEvidence } from './model-evidence.ts';

function header(data: unknown, id: Identity, format: string, fields: ReadonlyArray<string>) {
  const raw = record(document(data), [], ['format', 'instanceId', 'projectionId', 'revision', ...fields]);
  if (raw.format !== format) {
    invalid(['format'], `Expected ${format}`);
  }
  for (const key of ['instanceId', 'revision', 'projectionId'] as const) {
    if (raw[key] !== id[key]) {
      invalid([key], 'Incompatible replay identity');
    }
  }
  return raw;
}

async function at<T>(path: Path, decode: () => Promise<T>): Promise<T> {
  try {
    return await decode();
  } catch (error) {
    if (!(error instanceof InputError)) {
      throw error;
    }
    throw new InputError(
      error.issues.map(issue => ({ message: issue.message, path: [...path, ...(issue.path ?? [])] })),
      { cause: error },
    );
  }
}

export function makeScenario({ instanceId, projectionId, revision }: Identity, steps: ReadonlyArray<Input>): Scenario {
  return { format: 'scenario/1', instanceId, projectionId, revision, steps };
}

/** Decode a separate copy once. A transform may modify its input or return a non-JSON object. */
export async function prepare(
  data: unknown,
  id: Identity,
  boundary: Boundary,
  signal?: AbortSignal,
): Promise<Prepared> {
  const raw = header(data, id, 'scenario/1', ['steps']);
  if (!array(raw.steps) || !raw.steps.length) {
    invalid(['steps'], 'Expected one or more steps');
  }
  const commands: Array<Request> = [];
  const steps: Array<Input> = [];
  for (const [i, step] of raw.steps.entries()) {
    const path = ['steps', i];
    const { command, control } = record(step, path, ['command', 'control']);
    if (control !== null && (typeof control !== 'string' || !control.trim())) {
      invalid([...path, 'control'], 'Expected a control name or null');
    }
    const decoded = await decodeWithSignal(
      () => at([...path, 'command'], () => boundary.decodeCommand(structuredClone(command))),
      signal,
    );
    if (!command || typeof command !== 'object' || array(command) || command.name !== decoded.name) {
      invalid([...path, 'command', 'name'], 'Expected the original command name');
    }
    commands.push(decoded);
    steps.push({
      command: Object.hasOwn(command, 'payload')
        ? { name: command.name, payload: command.payload }
        : { name: command.name },
      control,
    });
  }
  return { scenario: makeScenario(id, steps), commands };
}

function isObservation(value: unknown): value is Observation {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.values(value).every(
      field => typeof field === 'string' || typeof field === 'boolean' || Number.isSafeInteger(field),
    )
  );
}

/** Only decoding a returned snapshot can produce this error, not calling the observer. */
export class ObservationError extends InputError {
  constructor(source: 'Live' | 'History', index: number, cause: InputError, prefix: Path) {
    super(
      cause.issues.map(issue => ({
        path: [...prefix, ...(issue.path ?? [])],
        message: `${source} observation ${index}: ${issue.message}`,
      })),
      { cause },
    );
  }
}

export async function readObservation(
  boundary: Boundary,
  data: unknown,
  source: 'Live' | 'History',
  index: number,
): Promise<Observation> {
  try {
    const decoded = await boundary.decodeObservation(data);
    if (!isObservation(decoded)) {
      invalid([], 'Expected an observation of scalar values');
    }
    // A concrete safe integer can still be too large for a literal in the history monitor.
    for (const key of boundary.fields.keys()) {
      if (literalError(decoded[key], key)) {
        invalid([key], 'Expected a signed 32-bit integer');
      }
    }
    return decoded;
  } catch (error) {
    if (!(error instanceof InputError)) {
      throw error;
    }
    const path = index === 0 ? ['initial'] : ['attempts', index - 1, 'observed'];
    throw new ObservationError(source, index, error, path);
  }
}

// Invalid JSON numbers can fail before the projection runs. The parser already
// supplies the full wire path; add the same observation number as for live reads.
function historyHeader(data: unknown, scenario: Scenario) {
  try {
    return header(data, scenario, 'history/1', ['scenarioId', 'initial', 'attempts']);
  } catch (error) {
    if (error instanceof InputError) {
      const [field, i, key] = error.issues[0]?.path ?? [];
      if (field === 'initial') {
        throw new ObservationError('History', 0, error, []);
      }
      if (field === 'attempts' && typeof i === 'number' && key === 'observed') {
        throw new ObservationError('History', i + 1, error, []);
      }
    }
    throw error;
  }
}

/** Correlate facts with the prepared input; only the history checker decides whether they are reachable. */
export async function readHistory(data: unknown, scenario: Scenario, boundary: Boundary): Promise<History> {
  const raw = historyHeader(data, scenario);
  if (raw.scenarioId !== scenarioId(scenario)) {
    invalid(['scenarioId'], 'History belongs to a different scenario');
  }
  if (!array(raw.attempts) || raw.attempts.length !== scenario.steps.length) {
    invalid(['attempts'], 'Expected one attempt per step');
  }
  const initial = await readObservation(boundary, raw.initial, 'History', 0);
  const attempts: Array<Attempt> = [];
  for (const [i, { command, control }] of scenario.steps.entries()) {
    const path = ['attempts', i];
    const entry = record(raw.attempts[i], path, ['attempt', 'command', 'fired', 'outcome', 'observed']);
    if (entry.attempt !== i + 1) {
      invalid([...path, 'attempt'], 'Out of order');
    }
    if (canonical(entry.command) !== canonical(command)) {
      invalid([...path, 'command'], 'Wrong encoded request');
    }
    if (entry.fired !== control) {
      invalid([...path, 'fired'], 'Control did not match the request');
    }
    const { outcome } = entry;
    const allowed = boundary.outcomes[command.name];
    if (
      typeof outcome !== 'string' ||
      !(allowed === 'atomic' ? outcome === command.name : allowed?.includes(outcome))
    ) {
      invalid([...path, 'outcome'], 'Unexpected outcome for this command');
    }
    const observed = await readObservation(boundary, entry.observed, 'History', i + 1);
    attempts.push({ attempt: i + 1, command, fired: control, outcome, observed });
  }
  const { instanceId, projectionId, revision } = scenario;
  return { format: 'history/1', instanceId, projectionId, revision, scenarioId: raw.scenarioId, initial, attempts };
}
