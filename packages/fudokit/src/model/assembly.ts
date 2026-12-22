import type { Json } from '../canonical.ts';
import { shape } from '../Schema.ts';
import type { Domain, InputError, MissingKey, Out } from '../Schema.ts';
import { checkWrite } from './domain.ts';
import { checkInitialLiterals, validateInit } from './init.ts';
import { assignment, declarations, node } from './nodes.ts';
import type {
  Action,
  Expr,
  Expression,
  Invariant,
  Model,
  Predicate,
  State,
  StateNode,
  Temporal,
  Update,
} from './nodes.ts';
import { captureUpdate, captureUpdates, handle, isRead, unconditional, validateActionKeys } from './rules.ts';
import type { Rule, Views } from './rules.ts';
import { bindCallback, entriesOf, invalid, segment, validateTerm } from './validate.ts';

export type Fields = Readonly<Record<string, Domain | undefined>>;
export type Handles<S extends Fields> = {
  readonly [K in keyof S]: Handle<S[K], K> | MissingKey<K>;
};
type Handle<D, K> = D extends Domain ? State<Out<D>, `${K & (string | number)}`> : never;
export type Scope = ReadonlyArray<string | number>;
const path = Symbol('state path');

function hasPath(state: StateNode): state is StateNode & { readonly [path]: Scope } {
  return path in state;
}

export function statePath(state: StateNode): Scope {
  if (!hasPath(state)) {
    invalid(state.name, 'Expected a state from a built model');
  }
  return state[path];
}

function qualify(scope: Scope, key: string) {
  const prefix = scope.map(part => (typeof part === 'number' ? `[${part}]` : part)).join('');
  return prefix ? `${prefix}.${key}` : key;
}

export interface Snapshot {
  readonly input: Json | InputError;
  readonly model: Model;
  readonly hasRootAction: (name: string) => boolean;
  readonly selectableField: (name: string) => StateNode | undefined;
}

/** All identity checks and indexes belong to one build, never to a reusable definition. */
export class Assembly {
  readonly states = new Map<string, StateNode>();
  readonly #exposedWrites = new WeakSet<Update[typeof assignment]>();
  readonly actions = new Map<string, Action>();
  readonly invariants = new Map<string, Invariant>();
  readonly targets = new Map<string, Invariant>();
  readonly temporal = new Map<string, Temporal>();
  readonly init: Array<Predicate> = [];
  readonly fields = new Map<string, StateNode>();
  readonly commands = new Set<string>();
  terminal?: Predicate;

  allocate<S extends Fields>(scope: Scope, fields: S): Handles<S>;
  allocate(scope: Scope, fields: Fields) {
    const entries = Object.entries(fields);
    if (scope.length && !entries.length) {
      invalid('states.' + scope.join('.'), 'Declare at least one state variable in a mounted fragment');
    }
    const handles = entries.map(([key, schema]) => {
      const name = qualify(scope, segment(key, 'states.' + key));
      const state = Object.freeze({
        _tag: 'State',
        name,
        domain: shape(schema, `states.${name}`),
        [path]: Object.freeze([...scope, key]),
      } as const);
      this.states.set(name, state);
      if (!scope.length) {
        this.fields.set(name, state);
      }
      return [key, handle(state)] as const;
    });
    const refs = Object.fromEntries(handles);
    Object.setPrototypeOf(refs, null);
    return Object.freeze(refs);
  }

  expose(scope: Scope, views: Views): Views {
    const prefix = qualify(scope, '');
    const local = (name: string, state: Expression) => {
      if (state?._tag !== 'State' || this.states.get(state.name) !== state || !state.name.startsWith(prefix)) {
        invalid(name, 'Expected local state from this build');
      }
      return state;
    };
    const entries = entriesOf(views, 'expose').map(([key, value]): readonly [string, Views[string]] => {
      const name = prefix + segment(key, 'expose.' + key);
      if (typeof value === 'function') {
        if (Object.keys(value).length) {
          invalid(name, 'Expose operations without attached properties; expose reads separately');
        }
        const invoke = bindCallback(value, views, name);
        const operation = (...args: Array<never>) => {
          const write = captureUpdate(name, invoke(...args));
          local(name, write[assignment].target);
          this.#exposedWrites.add(write[assignment]);
          return write;
        };
        return [key, operation];
      }
      if (!isRead(value)) {
        invalid(name, 'Expose a read view or an operation, not a writable handle');
      }
      const field = local(name, value[node]);
      if (!Object.isFrozen(value) || Object.getOwnPropertyDescriptor(value, node)?.value !== field) {
        invalid(name, 'Expose the immutable read returned by Spec.read, not a mutable or inherited wrapper');
      }
      this.fields.set(name, field);
      return [key, value];
    });
    const exposed = Object.fromEntries(entries);
    Object.setPrototypeOf(exposed, null);
    return Object.freeze(exposed);
  }

  predicate(scope: Scope, predicate: Expr<boolean>, at: string): Predicate {
    const expression = predicate?.[node];
    if (typeof expression !== 'boolean' && (!expression || typeof expression !== 'object')) {
      invalid(at, 'Expected a symbolic predicate');
    }
    validateTerm(this.states, expression, at, qualify(scope, ''));
    return expression;
  }

  action(scope: Scope, name: string, { when, fairness, updates: writes }: Extract<Rule, { kind: 'action' }>) {
    const at = `actions.${name}`;
    if (this.actions.has(name)) {
      invalid(at, 'Duplicate action name');
    }
    if (fairness !== undefined && fairness !== 'weak' && fairness !== 'strong') {
      invalid(at + '.fairness', 'Expected weak or strong fairness, or omit the option');
    }
    const guard = when === unconditional ? undefined : this.predicate(scope, when, at + '.when');
    // A spread copy of an action may have replaced its writes with a caller-owned list.
    const updates = captureUpdates(name, writes);
    const targets = new Set<StateNode>();
    for (const [index, write] of updates.entries()) {
      const { target, value } = write[assignment];
      const key = `${at}.updates[${index}]`;
      const prefix = qualify(scope, '');
      validateTerm(this.states, target, `${key}.target`, prefix);
      if (!scope.length && statePath(target).length > 1 && !this.#exposedWrites.has(write[assignment])) {
        invalid(`${key}.target`, 'Write private state through an exposed fragment operation');
      }
      validateTerm(this.states, value, `${key}.value`, prefix);
      const error = checkWrite(target, value, `${key}.value`);
      if (error) {
        throw error;
      }
      if (targets.has(target)) {
        invalid(`${key}.target`, `Duplicate write to "${target.name}"`);
      }
      targets.add(target);
    }
    this.actions.set(
      name,
      Object.freeze({ name, ...(guard !== undefined && { when: guard }), ...(fairness && { fairness }), updates }),
    );
  }

  add(scope: Scope, rules: ReadonlyArray<Rule>) {
    for (const rule of rules) {
      if (rule.kind === 'init') {
        const predicate = this.predicate(scope, rule.predicate, `init[${this.init.length}]`);
        const error = checkInitialLiterals(predicate);
        if (error) {
          throw error;
        }
        this.init.push(predicate);
        continue;
      }
      if (rule.kind === 'terminal') {
        if (scope.length || this.terminal !== undefined) {
          invalid('terminal', 'Declare one model-wide terminal condition at the root');
        }
        this.terminal = this.predicate(scope, rule.predicate, 'terminal');
        continue;
      }
      const name = qualify(scope, segment(rule.name, rule.kind));
      if (rule.kind === 'action') {
        validateActionKeys(name, rule, 'rule');
        this.action(scope, name, rule);
        if (!scope.length) {
          this.commands.add(name);
        }
        continue;
      }
      if (rule.kind === 'invariant' || rule.kind === 'reachable') {
        const kind = rule.kind === 'invariant' ? 'invariants' : 'targets';
        const at = `${kind}.${name}`;
        if (this[kind].has(name)) {
          invalid(at, 'Duplicate property name');
        }
        this[kind].set(
          name,
          Object.freeze({ name, predicate: this.predicate(scope, rule.predicate, at + '.predicate') }),
        );
        continue;
      }
      const at = `progress.${name}`;
      if (this.temporal.has(name)) {
        invalid(at, 'Duplicate temporal property');
      }
      if (rule.kind === 'leadsTo') {
        const when = this.predicate(scope, rule.when, at + '.when');
        const predicate = this.predicate(scope, rule.predicate, at + '.eventually');
        this.temporal.set(name, Object.freeze({ name, kind: rule.kind, when, predicate }));
      } else if (rule.kind === 'stabilizes' || rule.kind === 'eventually') {
        const predicate = this.predicate(scope, rule.predicate, at + '.predicate');
        this.temporal.set(name, Object.freeze({ name, kind: rule.kind, predicate }));
      } else {
        invalid(at, 'Unknown rule kind');
      }
    }
  }

  finish(name: string, input: Json | InputError): Snapshot {
    const states = Object.freeze([...this.states.values()]);
    if (!states.length) {
      invalid('states', 'Declare at least one state variable');
    }
    const error = validateInit(states, this.init);
    if (error) {
      throw error;
    }
    const data = Object.freeze({
      states,
      init: Object.freeze(this.init),
      ...(this.terminal !== undefined && { terminal: this.terminal }),
      actions: Object.freeze([...this.actions.values()]),
      temporal: Object.freeze([...this.temporal.values()]),
      targets: Object.freeze([...this.targets.values()]),
      invariants: Object.freeze([...this.invariants.values()]),
    });
    const { commands, fields } = this;
    return Object.freeze({
      input,
      model: Object.freeze({ name, [declarations]: data }),
      hasRootAction: (key: string) => commands.has(key),
      selectableField: (key: string) => fields.get(key),
    });
  }
}
