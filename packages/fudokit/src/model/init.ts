import { Predicate } from 'effect';

import { checkWrite, InvalidModel } from './domain.ts';
import type { StateNode, Term } from './nodes.ts';

function clauses(root: Term): ReadonlyArray<Term> {
  const pending = [root];
  const seen = new Set<Term>();
  const result: Array<Term> = [];
  while (pending.length) {
    const term = pending.pop();
    if (term === undefined || seen.has(term)) {
      continue;
    }
    seen.add(term);
    if (Predicate.isObjectKeyword(term) && term._tag === 'And') {
      pending.push(term.right, term.left);
    } else {
      result.push(term);
    }
  }
  return result;
}

function ready(root: Term, bound: ReadonlySet<StateNode>): boolean {
  // A later pass may have bound more variables. Only deduplicate within this walk.
  const pending = [root];
  const seen = new Set<Term>();
  while (pending.length) {
    const term = pending.pop();
    if (!Predicate.isObjectKeyword(term) || seen.has(term)) {
      continue;
    }
    seen.add(term);
    switch (term._tag) {
      case 'State':
        if (!bound.has(term)) {
          return false;
        }
        break;
      case 'Not':
        pending.push(term.operand);
        break;
      case 'InSet':
        if (term.set._tag === 'Range') {
          pending.push(term.set.to, term.set.from);
        }
        pending.push(term.operand);
        break;
      default:
        pending.push(term.right, term.left);
    }
  }
  return true;
}

function state(term: Term) {
  return Predicate.isObjectKeyword(term) && term._tag === 'State' ? term : undefined;
}

function bindingTarget(clause: Term, bound: ReadonlySet<StateNode>): StateNode | undefined {
  if (!Predicate.isObjectKeyword(clause)) {
    return;
  }
  if (clause._tag === 'InSet') {
    const target = state(clause.operand);
    if (
      target &&
      !bound.has(target) &&
      (clause.set._tag === 'Values' || (ready(clause.set.from, bound) && ready(clause.set.to, bound)))
    ) {
      return target;
    }
  } else if (clause._tag === 'Eq') {
    const left = state(clause.left);
    const right = state(clause.right);
    if (left && !bound.has(left) && ready(clause.right, bound)) {
      return left;
    }
    if (right && !bound.has(right) && ready(clause.left, bound)) {
      return right;
    }
  }
}

// Follow explicit finite choices to a fixed point. This does not establish satisfiability.
function finiteStates(
  terms: ReadonlyArray<Term>,
  onBind?: (index: number, clause: Term, target: StateNode) => void,
): ReadonlySet<StateNode> {
  const bound = new Set<StateNode>();
  let before;
  do {
    before = bound.size;
    for (const [index, clause] of terms.entries()) {
      const target = bindingTarget(clause, bound);
      if (target) {
        bound.add(target);
        onBind?.(index, clause, target);
      }
    }
  } while (bound.size > before);
  return bound;
}

export function validateInit(
  states: ReadonlyArray<StateNode>,
  predicates: ReadonlyArray<Term>,
): InvalidModel | undefined {
  const bound = finiteStates(predicates.flatMap(clauses));
  const missing = states.flatMap(s => (bound.has(s) ? [] : [s.name]));
  if (missing.length) {
    return new InvalidModel({
      path: `states.${missing[0]}`,
      message: `Supply a fixed value or finite initial choice for: ${missing.join(', ')}. Cyclic or non-enumerable conditions cannot bind state.`,
    });
  }
}

// TLC enumerates Init left to right. Orient binding equalities and retain the remaining conditions in author order.
export function planTlaInit(predicates: ReadonlyArray<Term>): ReadonlyArray<Term> {
  const terms = predicates.flatMap(clauses);
  const bindings = new Map<number, Term>();
  finiteStates(terms, (index, clause, target) => {
    if (Predicate.isObjectKeyword(clause) && clause._tag === 'Eq' && clause.right === target) {
      bindings.set(index, Object.freeze({ _tag: 'Eq', left: target, right: clause.left }));
    } else {
      bindings.set(index, clause);
    }
  });
  return Object.freeze([...bindings.values(), ...terms.filter((_, index) => !bindings.has(index))]);
}

export function checkInitialLiterals(predicate: Term): InvalidModel | undefined {
  for (const clause of clauses(predicate)) {
    if (!Predicate.isObjectKeyword(clause)) {
      continue;
    }
    if (clause._tag === 'Eq') {
      const left = state(clause.left);
      const target = left ?? state(clause.right);
      if (target) {
        const error = checkWrite(target, left ? clause.right : clause.left, `states.${target.name}.init`);
        if (error) {
          return error;
        }
      }
    }
    if (clause._tag === 'InSet') {
      const target = state(clause.operand);
      if (!target) {
        continue;
      }
      const path = `states.${target.name}.init`;
      if (clause.set._tag === 'Range') {
        const { from, to } = clause.set;
        if (typeof from !== 'number' || typeof to !== 'number' || from > to) {
          continue;
        }
        // Integer bounds are contiguous. For sparse domains check coverage without enumerating the range.
        const error = checkWrite(target, from, path) ?? checkWrite(target, to, path);
        if (error) {
          return error;
        }
        if (target.domain._tag === 'Literals') {
          const covered = new Set(target.domain.values.filter(v => typeof v === 'number' && v >= from && v <= to));
          if (covered.size !== to - from + 1) {
            return new InvalidModel({ path, message: 'Initial range contains values outside the literal domain' });
          }
        }
        continue;
      }
      for (const value of clause.set.values) {
        const error = checkWrite(target, value, path);
        if (error) {
          return error;
        }
      }
    }
  }
}
