import { createHash } from 'node:crypto';

import { canonical, invalid } from '../canonical.ts';
import type { Json } from '../canonical.ts';
import { inputOf, modelOf, statePath } from '../model/builder.ts';
import type { Built } from '../model/builder.ts';
import { assignment, declarations } from '../model/nodes.ts';
import type { Expression, Term } from '../model/nodes.ts';
import type { Boundary } from '../model/projection.ts';
import { parse } from './json.ts';
import type { Identity, Scenario } from './types.ts';

function digest(value: unknown) {
  return createHash('sha256').update(canonical(value)).digest('hex');
}

function named<T extends { readonly name: string }, A>(entries: ReadonlyArray<T>, describe: (entry: T) => A) {
  return Object.fromEntries(entries.map(entry => [entry.name, describe(entry)]));
}

// A state reference is a scoped path, not a copy of its domain or an emitter-assigned identifier.
function describe(value: Expression, term: (child: Term) => Json) {
  switch (value._tag) {
    case 'State':
      return { state: statePath(value) };
    case 'Not':
      return { op: value._tag, operand: term(value.operand) };
    case 'InSet': {
      const { set } = value;
      const domain = set._tag === 'Range' ? { from: term(set.from), to: term(set.to) } : { values: set.values };
      return { op: value._tag, operand: term(value.operand), domain };
    }
    default:
      return { op: value._tag, left: term(value.left), right: term(value.right) };
  }
}

// Hash children before parents. Deep DAGs must neither recurse nor expand shared nodes;
// equal expressions have the same reference whether shared or independently constructed.
function references() {
  const ids = new Map<Expression, string>();
  return (root: Term) => {
    if (typeof root !== 'object') {
      return root;
    }
    const stack = [root];
    while (stack.length) {
      const current = stack.at(-1);
      if (!current || ids.has(current)) {
        stack.pop();
        continue;
      }
      const shape = describe(current, child => {
        if (typeof child !== 'object') {
          return child;
        }
        const id = ids.get(child);
        if (!id) {
          stack.push(child);
          return null;
        }
        return { ref: id };
      });
      if (stack.at(-1) === current) {
        ids.set(current, digest(shape));
        stack.pop();
      }
    }
    return { ref: ids.get(root) };
  };
}

export function instanceId(built: Built): string {
  const model = modelOf(built);
  const term = references();
  const data = model[declarations];
  return digest({
    format: 'instance/1',
    name: model.name,
    arguments: parse(inputOf(built)),
    states: named(data.states, state => ({ path: statePath(state), domain: state.domain })),
    init: data.init.map(term),
    actions: named(data.actions, action => ({
      when: action.when ? term(action.when) : null,
      fairness: action.fairness ?? null,
      writes: Object.fromEntries(
        action.updates.map(write => {
          const { target, value } = write[assignment];
          return [target.name, term(value)];
        }),
      ),
    })),
    terminal: data.terminal ? term(data.terminal) : null,
    invariants: named(data.invariants, rule => term(rule.predicate)),
    targets: named(data.targets, rule => term(rule.predicate)),
    temporal: named(data.temporal, rule => ({
      kind: rule.kind,
      when: rule.kind === 'leadsTo' ? term(rule.when) : null,
      predicate: term(rule.predicate),
    })),
  });
}

export function identity(built: Built, boundary: Boundary, revision: string): Identity {
  if (typeof revision !== 'string' || !revision.trim()) {
    invalid(['revision'], 'Expected an explicit mapping revision');
  }
  const projectionId = digest({
    format: 'projection/1',
    revision,
    fields: Object.fromEntries(Array.from(boundary.fields, ([key, state]) => [key, statePath(state)])),
    observeAt: boundary.observeAt,
    outcomes: Object.fromEntries(
      Object.entries(boundary.outcomes).map(([name, roles]) => [name, roles === 'atomic' ? roles : roles.toSorted()]),
    ),
    payloads: boundary.payloads.toSorted(),
    hidden: boundary.hidden.toSorted(),
    excluded: boundary.excluded.toSorted(),
  });
  return { instanceId: instanceId(built), projectionId, revision };
}

/** The scenario/1 format tag is part of the hashed UTF-8 document. */
export function scenarioId(scenario: Scenario): string {
  return digest(scenario);
}
