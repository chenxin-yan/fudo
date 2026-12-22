import { planTlaInit } from '../model/init.ts';
import { assignment, declarations } from '../model/nodes.ts';
import type { Fairness, Invariant, Temporal, Model, StateNode } from '../model/nodes.ts';
import { makeRenderer } from './render.ts';

export interface Artifacts {
  readonly name: string;
  readonly fairness: ReadonlyArray<{ readonly action: string; readonly kind: Fairness }>;
  readonly temporal?: string;
  readonly module: string;
  readonly config: string;
  readonly names: {
    readonly states: Record<string, string>;
    readonly actions: Record<string, string>;
    readonly invariants: Record<string, string>;
    readonly strings: Record<string, string>;
  };
}

function identifier(prefix: string, index: number, name: string) {
  return prefix + index + '_' + name.replaceAll(/[^a-zA-Z0-9_]/gu, '_');
}

function conjunction(parts: ReadonlyArray<string>) {
  return parts.map(part => String.raw`  /\ ` + part).join('\n');
}

export function compile(model: Model, query?: Invariant | Temporal): Artifacts {
  const data = model[declarations];
  const target = query && !('kind' in query) ? query : undefined;
  const temporal = query && 'kind' in query ? query : undefined;
  const fairness: Array<{ action: string; kind: Fairness }> = [];
  const assumptions: Array<string> = [];
  const names: Artifacts['names'] = { states: {}, actions: {}, invariants: {}, strings: {} };
  const variables = new Map<StateNode, string>();
  for (const [index, state] of data.states.entries()) {
    const id = identifier('v', index, state.name);
    variables.set(state, id);
    names.states[id] = state.name;
  }

  const { render, variable, typeCheck, definitions } = makeRenderer(variables, names.strings);

  // TLC rejects a constant FALSE as a configuration error before it enumerates Init.
  // Give every invariant state level without constraining which states can occur.
  const [first] = variables.values();
  const header = [
    '---- MODULE Model ----',
    'EXTENDS Integers',
    'VARIABLES ' + [...variables.values()].join(', '),
    'AtState(P) == (' + first + ' = ' + first + String.raw`) /\ P`,
  ];
  const lines = [
    'Init ==\n' + conjunction(planTlaInit(data.init).map(render)),
    'TypeOK ==\n' + conjunction(data.states.map(typeCheck)),
  ];
  for (const [index, action] of data.actions.entries()) {
    const id = identifier('a', index, action.name);
    names.actions[id] = action.name;
    if (temporal && action.fairness) {
      fairness.push({ action: action.name, kind: action.fairness });
      assumptions.push((action.fairness === 'weak' ? 'WF' : 'SF') + '_vars(' + id + ')');
    }
    // A guard is a Boolean test, not a set of alternative actions. Otherwise TLC
    // enumerates the same successor once for every true branch of a disjunction.
    const parts = action.when !== undefined ? ['(' + render(action.when) + ' = TRUE)'] : [];
    const unchanged = new Set(variables.values());
    for (const update of action.updates) {
      const { target, value } = update[assignment];
      const key = variable(target);
      parts.push(key + "' = " + render(value));
      unchanged.delete(key);
    }
    if (unchanged.size) {
      parts.push('UNCHANGED <<' + [...unchanged].join(', ') + '>>');
    }
    lines.push(id + ' ==\n' + conjunction(parts));
  }
  const config = temporal
    ? ['SPECIFICATION Behavior', 'INVARIANT TypeOK']
    : ['INIT Init', 'NEXT Next', 'INVARIANT TypeOK'];
  const vars = '<<' + [...variables.values()].join(', ') + '>>';
  const work = Object.keys(names.actions).join(String.raw` \/ `) || String.raw`FALSE /\ UNCHANGED ` + vars;
  if (data.terminal !== undefined && !target) {
    lines.push(
      'Work == ' + work,
      'Done == ' + render(data.terminal),
      String.raw`Next == Work \/ (Done /\ UNCHANGED ` + vars + ')',
      'TerminalIsIdle == Done => ~ENABLED Work',
    );
    names.invariants.TerminalIsIdle = 'terminal';
    config.push('INVARIANT TerminalIsIdle');
  } else {
    lines.push('Next == ' + work);
  }
  if (temporal) {
    const predicate = '(' + render(temporal.predicate) + ')';
    const formula =
      temporal.kind === 'leadsTo'
        ? '(' + render(temporal.when) + ') ~> ' + predicate
        : (temporal.kind === 'eventually' ? '<>' : '<>[]') + predicate;
    lines.push(
      'vars == ' + vars,
      'Behavior ==\n' + conjunction(['Init', '[][Next]_vars', ...assumptions]),
      'Progress == ' + formula,
    );
    config.push('PROPERTY Progress');
  }
  if (target) {
    names.invariants.NoWitness = target.name;
    lines.push('NoWitness == ~AtState(' + render(target.predicate) + ')');
    // Only the safety run judges deadlock. A stalled branch cannot rule out a witness elsewhere.
    config.push('CHECK_DEADLOCK FALSE', 'INVARIANT NoWitness');
  }
  for (const [index, invariant] of (query ? [] : data.invariants).entries()) {
    const id = identifier('p', index, invariant.name);
    names.invariants[id] = invariant.name;
    lines.push(id + ' == AtState(' + render(invariant.predicate) + ')');
    config.push('INVARIANT ' + id);
  }
  return {
    fairness,
    ...(temporal && { temporal: temporal.name }),
    name: model.name,
    module: [...header, ...definitions, ...lines, '====', ''].join('\n\n'),
    config: config.join('\n') + '\n',
    names,
  };
}
