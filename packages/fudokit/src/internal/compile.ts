import { Predicate } from 'effect';

import { planTlaInit } from './init.ts';
import { assignment, declarations } from './model.ts';
import type { BinaryOp, Expression, Fairness, Invariant, Temporal, Model, Scalar, StateNode, Term } from './model.ts';

const operators: Record<BinaryOp, string> = {
  Eq: '=',
  Lt: '<',
  Lte: '<=',
  Gt: '>',
  Gte: '>=',
  Add: '+',
  Sub: '-',
  Mul: '*',
  And: '/\\',
  Or: String.raw`\/`,
  Implies: '=>',
};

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
  const strings = new Map<string, string>();
  for (const [index, state] of data.states.entries()) {
    const id = identifier('v', index, state.name);
    variables.set(state, id);
    names.states[id] = state.name;
  }

  function variable(state: StateNode) {
    const id = variables.get(state);
    if (id === undefined) {
      throw new Error('Unbound state: ' + state.name);
    }
    return id;
  }

  // Intern string values so author text cannot become TLA+ source.
  function literal(value: Scalar): string {
    if (typeof value === 'boolean') {
      return value ? 'TRUE' : 'FALSE';
    }
    if (typeof value === 'number') {
      return value === -2_147_483_648 ? '(-2147483647 - 1)' : '(' + value + ')';
    }
    const id = strings.get(value) ?? 's' + strings.size;
    strings.set(value, id);
    names.strings[id] = value;
    return '"' + id + '"';
  }

  function format(expr: Expression, render: (term: Term) => string): string {
    switch (expr._tag) {
      case 'State':
        return variable(expr);
      case 'Not':
        return '(~' + render(expr.operand) + ')';
      case 'InSet': {
        const set =
          expr.set._tag === 'Range'
            ? render(expr.set.from) + '..' + render(expr.set.to)
            : '{' + expr.set.values.map(literal).join(', ') + '}';
        return '(' + render(expr.operand) + String.raw` \in ` + set + ')';
      }
      default:
        return '(' + render(expr.left) + ' ' + operators[expr._tag] + ' ' + render(expr.right) + ')';
    }
  }

  const definitions: Array<string> = [];

  // Visit operands before their parents. Name shared calculations, but keep ordinary expressions inline.
  function render(root: Term): string {
    const pending = [{ term: root, expanded: false }];
    const seen = new Set<Expression>();
    const shared = new Set<Expression>();
    const ordered: Array<Expression> = [];
    while (pending.length) {
      const item = pending.pop();
      if (!item || !Predicate.isObjectKeyword(item.term)) {
        continue;
      }
      const expr = item.term;
      if (item.expanded) {
        ordered.push(expr);
      } else if (seen.has(expr)) {
        shared.add(expr);
      } else {
        seen.add(expr);
        pending.push({ term: expr, expanded: true });
        if (expr._tag === 'InSet' || expr._tag === 'Not') {
          if (expr._tag === 'InSet' && expr.set._tag === 'Range') {
            pending.push({ term: expr.set.to, expanded: false }, { term: expr.set.from, expanded: false });
          }
          pending.push({ term: expr.operand, expanded: false });
        } else if (expr._tag !== 'State') {
          pending.push({ term: expr.right, expanded: false }, { term: expr.left, expanded: false });
        }
      }
    }
    const rendered = new Map<Expression, string>();
    function reference(term: Term): string {
      if (!Predicate.isObjectKeyword(term)) {
        return literal(term);
      }
      const value = rendered.get(term);
      if (value === undefined) {
        throw new Error('Unbound expression');
      }
      return value;
    }
    for (const expr of ordered) {
      // P /\ P and P \/ P are just P. Keep one evaluation, including any arithmetic failure.
      if ((expr._tag === 'And' || expr._tag === 'Or') && expr.left === expr.right) {
        rendered.set(expr, reference(expr.left));
        continue;
      }
      const value = format(expr, reference);
      if (shared.has(expr) && expr._tag !== 'State') {
        const name = 'subexpr' + definitions.length;
        definitions.push(name + ' == ' + value);
        rendered.set(expr, name);
      } else {
        rendered.set(expr, value);
      }
    }
    return reference(root);
  }

  function typeCheck(state: StateNode) {
    const id = variable(state);
    const domain = state.domain;
    if (domain._tag === 'Boolean') {
      return id + String.raw` \in BOOLEAN`;
    }
    if (domain._tag === 'Literals') {
      return id + String.raw` \in {` + domain.values.map(literal).join(', ') + '}';
    }
    return [id + String.raw` \in Int`, ...domain.bounds.map(b => id + ' ' + b.op + ' ' + literal(b.value))].join(
      String.raw` /\ `,
    );
  }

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
    const parts = action.when ? ['(' + render(action.when) + ' = TRUE)'] : [];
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
  if (data.terminal && !target) {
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
