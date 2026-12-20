import { Predicate } from 'effect';

import type { BinaryOp, Expression, Scalar, StateNode, Term } from '../model/nodes.ts';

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

// Variable names, interned literals and shared expression definitions belong to one module.
export function makeRenderer(variables: ReadonlyMap<StateNode, string>, stringNames: Record<string, string>) {
  const strings = new Map<string, string>();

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
    stringNames[id] = value;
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

  return { render, variable, typeCheck, definitions };
}
