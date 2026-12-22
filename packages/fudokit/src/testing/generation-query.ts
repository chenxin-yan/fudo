import { assignment, declarations } from '../model/nodes.ts';
import type { Action, Expression, Model, Scalar, StateNode, Term, Update } from '../model/nodes.ts';
import type { Boundary } from '../model/projection.ts';
import { compile } from '../tla/compile.ts';
import type { Bounds, Input } from './types.ts';

export interface Choice {
  readonly input: Input;
  readonly key: string;
  readonly attempts?: ReadonlyArray<number>;
  readonly outcomes: ReadonlyArray<string>;
}

function eq(left: Term, right: Term): Expression {
  return { _tag: 'Eq', left, right };
}

function and(left: Term, right: Term): Expression {
  return { _tag: 'And', left, right };
}

function oneOf(operand: Term, values: ReadonlyArray<Scalar>): Expression {
  return { _tag: 'InSet', operand, set: { _tag: 'Values', values } };
}

function set(target: StateNode, value: Term): Update {
  return { [assignment]: { target, value } };
}

// A leading dot is impossible in a model path. Keep original action names in the trace.
export const selected = '.choice';

export function generationQuery(
  model: Model,
  boundary: Boundary,
  choices: ReadonlyArray<Choice>,
  bounds: Bounds,
  seen: ReadonlyArray<ReadonlyArray<Choice>>,
) {
  const data = model[declarations];
  const states = [...data.states];
  const init = [...data.init];
  const actions: Array<Action> = [];
  function variable(name: string, domain: StateNode['domain'], initial: Scalar): StateNode {
    const state = { _tag: 'State', name, domain } as const;
    states.push(state);
    init.push(eq(state, initial));
    return state;
  }
  const count = variable('.count', { _tag: 'Integer', bounds: [] }, 0);
  const choice = variable(selected, { _tag: 'Literals', values: ['', ...choices.map(c => c.key)] }, '');
  const pending = variable('.pending', { _tag: 'Boolean' }, false);
  const eligible = variable('.eligible', { _tag: 'Boolean' }, false);

  // Remember only whether each previous sequence still matches the current prefix.
  // Length is checked separately: a repeat can extend an already selected case.
  let predicate: Expression = eligible;
  const prefixes = seen.map((sequence, i) => {
    const matches = variable(`.matches[${i}]`, { _tag: 'Boolean' }, true);
    predicate = and(predicate, { _tag: 'Not', operand: and(matches, eq(count, sequence.length)) });
    return { sequence, matches };
  });
  function add(action: Action, guard: Expression, ...updates: Array<Update>) {
    const when = action.when !== undefined ? and(guard, action.when) : guard;
    actions.push({ ...action, when, updates: [...action.updates, ...updates] });
  }
  const ready = and(eq(pending, false), { _tag: 'Lt', left: count, right: bounds.maxCommands });
  for (const action of data.actions) {
    const { name } = action;
    const end = bounds.endOn === undefined || bounds.endOn.includes(name);
    if (boundary.hidden.includes(name)) {
      actions.push(action);
    } else if (Object.hasOwn(boundary.outcomes, name)) {
      const atomic = boundary.outcomes[name] === 'atomic';
      for (const option of choices) {
        if (option.input.command.name !== name) {
          continue;
        }
        const positions = option.attempts?.flatMap(n => (n <= bounds.maxCommands ? [n - 1] : []));
        add(
          action,
          positions ? and(ready, oneOf(count, positions)) : ready,
          set(count, { _tag: 'Add', left: count, right: 1 }),
          set(choice, option.key),
          set(pending, !atomic),
          set(eligible, atomic && end),
          ...prefixes.map(({ sequence, matches }) => {
            const same = sequence.flatMap((step, i) => (step.key === option.key ? [i] : []));
            return set(matches, and(matches, oneOf(count, same)));
          }),
        );
      }
    } else {
      const allowed = choices.flatMap(c => (c.outcomes.includes(name) ? [c.key] : []));
      if (allowed.length) {
        add(action, and(pending, oneOf(choice, allowed)), set(pending, false), set(eligible, end));
      }
    }
  }
  const monitored = { ...model, [declarations]: { ...data, states, init, actions } };
  return compile(monitored, { name: 'Unseen completed input sequence', predicate });
}
