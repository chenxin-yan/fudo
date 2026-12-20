import { Predicate } from 'effect';

import { checkWrite, InvalidModel } from './domain.ts';
import type { StateNode, Term } from './model.ts';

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

function ready(root: Term, bound: Set<StateNode>): boolean {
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

// TLC enumerates Init left to right. Select only explicit bindings, then keep every remaining constraint.
export function planInit(
  states: ReadonlyArray<StateNode>,
  predicates: ReadonlyArray<Term>,
): ReadonlyArray<Term> | InvalidModel {
  const remaining = new Set(predicates.flatMap(clauses));
  const ordered: Array<Term> = [];
  const bound = new Set<StateNode>();
  while (bound.size < states.length) {
    const before = bound.size;
    for (const clause of remaining) {
      if (!Predicate.isObjectKeyword(clause)) {
        continue;
      }
      let target: StateNode | undefined;
      let binding: Term = clause;
      if (clause._tag === 'InSet') {
        if (clause.set._tag === 'Range' && (!ready(clause.set.from, bound) || !ready(clause.set.to, bound))) {
          continue;
        }
        target = state(clause.operand);
      } else if (clause._tag === 'Eq') {
        if (ready(clause.right, bound)) {
          target = state(clause.left);
        } else if (ready(clause.left, bound)) {
          target = state(clause.right);
          binding = Object.freeze({ _tag: 'Eq', left: clause.right, right: clause.left });
        }
      }
      if (!target || bound.has(target)) {
        continue;
      }
      bound.add(target);
      remaining.delete(clause);
      ordered.push(binding);
    }
    if (bound.size === before) {
      const missing = states.flatMap(s => (bound.has(s) ? [] : [s.name]));
      return new InvalidModel({
        path: `states.${missing[0]}`,
        message: `Supply a fixed value or finite initial choice for: ${missing.join(', ')}. Cyclic or non-enumerable conditions cannot bind state.`,
      });
    }
  }
  return Object.freeze([...ordered, ...remaining]);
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
