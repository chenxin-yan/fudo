import { CheckerError } from '../Checker.ts';
import type { Step } from '../Checker.ts';
import { assignment, declarations } from '../model/nodes.ts';
import type { Action, Expression, Model, StateNode } from '../model/nodes.ts';
import type { Boundary } from '../model/projection.ts';
import { InputError } from '../Schema.ts';
import { compile } from '../tla/compile.ts';
import { checkQuery, onQueryError, QueryError } from '../verification/check.ts';
import type { RunOptions } from '../verification/check.ts';
import { traceReader } from '../verification/traces.ts';
import type { Trace } from '../verification/traces.ts';
import type { History, Observation, Search } from './types.ts';

type Query = Search;
type Stop = Exclude<Query, { _tag: 'Passed' | 'Witness' }>;
type Through = 'observation' | 'request';
export interface Diagnostic {
  readonly through: Through;
  readonly index: number;
  readonly result: Query;
}

export class HistoryCheckError extends QueryError<Pick<Validation, 'full' | 'diagnostics'>> {}

export type Validation = {
  readonly full: Query;
  readonly diagnostics: ReadonlyArray<Diagnostic>;
  readonly localization: number;
} & (
  | { readonly _tag: 'Matched'; readonly witness: Trace<unknown, string> }
  | { readonly _tag: 'Inconclusive'; readonly stop: Stop }
  | {
      readonly _tag: 'Mismatch';
      readonly index: 0;
      readonly observed: Observation;
      readonly reason: 'initial';
    }
  | ({
      readonly index: number;
      readonly observed: Observation;
      readonly previous: Trace<unknown, string>;
    } & (
      | { readonly _tag: 'Mismatch'; readonly reason: 'outcome-or-observation' }
      | { readonly _tag: 'Unavailable'; readonly reason: 'request' }
    ))
);

// A leading dot is impossible in an authored path. These two names belong only to the monitor.
const cursor: StateNode = { _tag: 'State', name: '.cursor', domain: { _tag: 'Integer', bounds: [] } };
const read = '.read';

function at(index: number): Expression {
  return { _tag: 'Eq', left: cursor, right: index };
}

function guard(action: Action, gate: Expression): Expression {
  return action.when !== undefined ? { _tag: 'And', left: gate, right: action.when } : gate;
}

function monitor(model: Model, boundary: Boundary, history: History, index: number, through: Through) {
  const data = model[declarations];
  const actions = new Map(data.actions.map(action => [action.name, action]));
  const events: Array<Action> = [];
  const hiddenAt: Array<number> = [];

  function consume(name: string) {
    const action = actions.get(name);
    if (!action) {
      throw new InputError([{ message: `Unknown model action: ${name}` }]);
    }
    hiddenAt.push(events.length);
    events.push(action);
  }

  function observe(observed: Observation) {
    let when: Expression | undefined;
    for (const [key, field] of boundary.fields) {
      const value = observed[key];
      if (value === undefined) {
        throw new InputError([{ path: [key], message: 'Missing observation' }]);
      }
      const matches: Expression = { _tag: 'Eq', left: field, right: value };
      when = when ? { _tag: 'And', left: when, right: matches } : matches;
    }
    events.push({ name: read, ...(when && { when }), updates: [] });
  }

  // Read before enabling any model action. A wrong initial observation stalls the monitor,
  // whereas an unsatisfiable Init still produces the checker's zero-initial-states error.
  observe(history.initial);
  for (const attempt of history.attempts.slice(0, index)) {
    consume(attempt.command.name);
    if (through === 'request' && attempt.attempt === index) {
      break;
    }
    if (boundary.outcomes[attempt.command.name] !== 'atomic') {
      consume(attempt.outcome);
    }
    if (boundary.observeAt === 'after') {
      hiddenAt.push(events.length);
    }
    observe(attempt.observed);
  }

  const steps: Array<Action> = events.map((action, i) => ({
    name: action.name,
    when: guard(action, at(i)),
    updates: [...action.updates, { [assignment]: { target: cursor, value: i + 1 } }],
  }));
  const allowed: Expression = { _tag: 'InSet', operand: cursor, set: { _tag: 'Values', values: hiddenAt } };
  for (const action of data.actions) {
    if (boundary.hidden.includes(action.name)) {
      steps.push({ ...action, when: guard(action, allowed) });
    }
  }
  const constrained = {
    name: model.name,
    [declarations]: { ...data, states: [...data.states, cursor], init: [...data.init, at(0)], actions: steps },
  };
  const artifacts = compile(constrained, { name: `${through} ${index}`, predicate: at(events.length) });
  return { artifacts, events };
}

// Keep the native evidence, but return the model's own actions and state fields to callers.
function witness(trace: ReadonlyArray<Step>, events: ReadonlyArray<Action>, boundary: Boundary): Array<Step> {
  const path: Array<Step> = [];
  let position = 0;
  for (const [i, step] of trace.entries()) {
    const { [cursor.name]: value, ...state } = step.state;
    if (i > 0 && step.action === events[position]?.name) {
      position++;
    } else if (i === 0 ? 'action' in step : !step.action || !boundary.hidden.includes(step.action)) {
      throw new CheckerError({ message: 'Unexpected action in history witness' });
    }
    if (value !== position) {
      throw new CheckerError({ message: 'Invalid cursor in history witness' });
    }
    if (step.action !== read) {
      path.push(step.action ? { action: step.action, state } : { state });
    }
  }
  if (position !== events.length) {
    throw new CheckerError({ message: 'Incomplete history witness' });
  }
  return path;
}

export async function validateHistory(
  model: Model,
  boundary: Boundary,
  history: History,
  { checker, ...options }: RunOptions,
): Promise<Validation> {
  const { trace } = traceReader(model);
  const diagnostics: Array<Diagnostic> = [];
  async function query(index: number, through: Through): Promise<Query> {
    const { artifacts, events } = monitor(model, boundary, history, index, through);
    const result = await checkQuery(artifacts, checker, options);
    if (result._tag === 'Violation' || result._tag === 'Deadlock') {
      throw new CheckerError({ message: 'Unexpected finding in history monitor: ' + result.reason });
    }
    return result._tag === 'Witness' ? { ...result, trace: trace(witness(result.trace, events, boundary)) } : result;
  }

  let high = history.attempts.length;
  const full = await query(high, 'observation');
  const evidence = () => ({ full, diagnostics, localization: diagnostics.length });
  if (full._tag === 'Witness') {
    return { ...evidence(), _tag: 'Matched', witness: full.trace };
  }
  if (full._tag !== 'Passed') {
    return { ...evidence(), _tag: 'Inconclusive', stop: full };
  }

  async function diagnose(index: number, through: Through) {
    const result = await query(index, through).catch(
      onQueryError(options.signal, cause => new HistoryCheckError(`${through} ${index}`, { full, diagnostics }, cause)),
    );
    diagnostics.push({ index, through, result });
    return result;
  }

  // Every prefix of a match also matches. Search from Init each time: a witness for a
  // shorter prefix can make different hidden choices than the path we need later.
  let low = -1;
  let previous: Trace<unknown, string> | undefined;
  while (high - low > 1) {
    const index = Math.ceil((low + high) / 2);
    const result = await diagnose(index, 'observation');
    if (result._tag === 'Witness') {
      low = index;
      previous = result.trace;
    } else if (result._tag === 'Passed') {
      high = index;
    } else {
      return { ...evidence(), _tag: 'Inconclusive', stop: result };
    }
  }

  const attempt = history.attempts[high - 1];
  if (!attempt || !previous) {
    return { ...evidence(), _tag: 'Mismatch', index: 0, reason: 'initial', observed: history.initial };
  }
  const result = await diagnose(high, 'request');
  const failure = { ...evidence(), index: high, observed: attempt.observed, previous };
  if (result._tag === 'Passed') {
    return { ...failure, _tag: 'Unavailable', reason: 'request' };
  }
  if (result._tag === 'Witness') {
    return { ...failure, _tag: 'Mismatch', reason: 'outcome-or-observation' };
  }
  return { ...evidence(), _tag: 'Inconclusive', stop: result };
}
