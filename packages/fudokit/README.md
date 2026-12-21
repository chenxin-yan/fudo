# Fudo

Fudo checks finite models with official TLC. Describe the behavior you want, independently of application code. A passing result verifies this instance of the model, not its implementation.

Install `fudokit` as a development dependency and [provision Java and TLC](#check-a-model).

```ts
import { Expr, Schema, Spec } from 'fudokit';
import { Tlc } from 'fudokit/checker/tlc';

const Counter = Spec.define('Counter', {
  input: Schema.struct({ limit: Schema.natural(), stride: Schema.natural() }),
  state: { count: Schema.natural() },
  rules: ({ count }, { limit, stride }) => [
    Spec.init(Expr.eq(count, 0)),
    Spec.action('Increment', {
      when: Expr.lt(count, limit),
      updates: [Spec.set(count, Expr.add(count, stride))],
    }),
    Spec.action('Reset', { when: Expr.gte(count, limit), updates: [Spec.set(count, 0)] }),
    Spec.invariant('WithinLimit', Expr.lte(count, limit)),
  ],
});

const checker = Tlc.make({ java: 'java', jar: './tla2tools.jar' });
const report = await Spec.check(Counter({ limit: 10, stride: 1 }), { checker, timeoutMs: 30_000 });
if (report._tag !== 'Passed') throw new Error('Counter: ' + report._tag);
// 1 initial state, 11 distinct states
```

Change `stride` to 3 and TLC reports `WithinLimit` failing at `0 → 3 → 6 → 9 → 12`. Negative findings resolve the Promise. Check the verdict, not just whether the call succeeded.

[Project and development guide](https://github.com/chenxin-yan/fudo)

## Authoring

The root exports `Spec`, `Expr` and `Schema`. Named imports from `fudokit/spec`, `fudokit/expr` and `fudokit/schema` let bundlers omit unused operations. The checker contract lives at `fudokit/checker`, not in a barrel of concrete providers.

`Counter.name` and `Counter.inputSchema` are available without a build. Calling the definition creates a lazy instance. Omit `input` and call the definition without arguments for a fixed model. `rules(state, input, parts)` receives symbolic state references, decoded input and any fragment views. Return the declarations in a list. They describe the model; their order does not schedule its actions.

Put `parts` before `rules` so TypeScript infers the mounted views before typing the rules callback. If `rules` comes first, annotate the input of `parts`, for example `parts: (count: number) => ({ nodes: Spec.each(count, Store) })`. Otherwise TypeScript can widen the mounted state and action names.

Use direct calls for simple expressions, e.g. `Expr.add(count, 1)`. For composition, `count.pipe(Expr.add(1), Expr.lte(limit))` means `Expr.lte(Expr.add(count, 1), limit)`. Pipes put the reference on the left: `count.pipe(Expr.sub(3))` means `count - 3`.

Use `Expr.and(p, q)`, `Expr.or(p, q)` and `Expr.not(p)`. JavaScript sees truthy objects: `p && q` keeps only `q`, `p || q` keeps only `p` and `!p` produces a raw Boolean. TypeScript can reject the Boolean but cannot recover a discarded operand or a rule missing from the returned list.

## Inputs and state

`input` accepts [Standard Schema v1](https://standardschema.dev/schema), including asynchronous transformations. The caller supplies encoded data. Rules see the decoded value. Use pure validators: Fudo requests validation once per build but a validator can retry its own transformations. Third-party validators control their own excess field policies.

`Schema.struct` requires exactly its declared fields. Its decoded records, like the state handles and fragment views passed to `rules`, have no object prototype. Use `Object.hasOwn(record, key)` to check membership. A computed name may be absent even if its value type is known.

Symbolic `state` needs constraints Fudo can translate exactly. Use `Schema.boolean()`, `Schema.natural()`, `Schema.integer()`, inclusive bounds such as `Schema.integer({ min: 1, max: 5 })`, or `Schema.literals('queued', 'done')`. These domains also validate concrete values. `Schema.struct` is an input helper, not a symbolic domain. Opaque checks and transformations do not become TLA+ simply because a validator can export JSON Schema.

Numeric literals in symbolic expressions and domains must fit signed 32-bit integers. This is a checker limit, not a search range. Invalid literal assignments fail during construction. Computed out-of-domain values remain visible as schema violations, even in an initial state. Arithmetic overflow is an evaluation failure.

All `Spec.init` predicates hold together. Supply a fixed value or finite choices such as `Expr.inSet(count, Expr.range(0, 10))`. Schema bounds do not select initial states. Collecting all constraints before computing the TLA+ binding order lets dependent equalities appear first. Unbound cycles and missing sources fail at build time. A completed search that finds no initial states is an invalid model.

## Private fragments

```ts
const Store = Spec.fragment({
  state: { saved: Schema.natural() },
  rules: ({ saved }) => [Spec.init(Expr.eq(saved, 0))],
  expose: ({ saved }) => ({
    count: Spec.read(saved),
    save: () => Spec.set(saved, Expr.add(saved, 1)),
  }),
});

const Job = Spec.define('Job', {
  state: { phase: Schema.literals('queued', 'running', 'done') },
  parts: () => ({ store: Store }),
  rules: ({ phase }, _, { store }) => [
    Spec.init(Expr.eq(phase, 'queued')),
    Spec.action('Start', { when: Expr.eq(phase, 'queued'), updates: [Spec.set(phase, 'running')] }),
    Spec.action('Finish', {
      when: Expr.eq(phase, 'running'),
      updates: [Spec.set(phase, 'done'), store.save()],
    }),
    Spec.invariant('SavedOnce', Expr.lte(store.count, 1)),
    Spec.terminal(Expr.eq(phase, 'done')),
    Spec.reachable('Finished', Expr.eq(phase, 'done')),
  ],
});
```

`Spec.read` gives the parent a read-only expression. An operation such as `store.save()` returns an update. The parent can combine it with another update in one atomic action without a direct write handle. All updates read the same previous state. An action without `when` is unconditional. If a read is optional, narrow it before using it as a guard. An explicit `when: undefined` is invalid, even on a copied action.

Expose reads and operations separately. Use `Spec.read(field)` for a guard and return `Spec.set(field, value)` from an operation. Put the guard on the parent action, for example `Spec.action('Close', { when: gate.ready, updates: [gate.close()] })`. Do not attach properties to operations or updates. Only the owning fragment’s operations can supply private writes to a parent.

Mount repeated fragments with `parts: ({ replicas }) => ({ nodes: Spec.each(replicas, Replica) })`. Each copy has its own state, actions and fairness. For a zero-based index validated by `Schema.natural()`, use `const node = nodes.at(selected);` and check `if (!node) throw new RangeError('Unknown replica');` before calling an operation. Unlike `nodes[selected]`, `.at()` requires that check even without TypeScript’s `noUncheckedIndexedAccess`. A concrete loop constructs a finite model; it is not symbolic quantification. Never reuse state handles across builds.

## Assert a result or inspect a trace

Use `await Spec.assert(instance, { checker })` **instead of** `Spec.check` in a test that requires a pass. A non-pass throws `Spec.VerificationError` with the report. Input, model, cancellation and checker errors remain distinct. To test an expected violation, inspect the report directly:

```ts
const broken = await Spec.check(Counter({ limit: 10, stride: 3 }), { checker });
if (broken._tag !== 'Violation' || broken.reason !== 'invariant' || broken.property !== 'WithinLimit') {
  throw new Error('Expected WithinLimit to fail');
}
const counts = broken.trace.map(step => step.state.count); // 0, 3, 6, 9, 12
```

A witness or counterexample starts with a state and no incoming action. Subsequent steps carry the action that produced the state. The full model trace preserves private fields: `step.state.store.saved` uses the original field, not its exposed alias `count`. State records are frozen dictionaries without inherited properties. Use `Object.hasOwn` to check for an optional field. Repeated fragments form arrays with runtime lengths. Use `Spec.StateOf<typeof Job>`, `Spec.ActionOf<typeof Job>` and `Spec.Report<typeof Job>` for the model types. Narrow a finding by reason: a schema counterexample preserves the offending scalar rather than claiming a valid domain value.

## Choose a boundary for an implementation

A model action describes a possible transition. A command selects what a caller can request. For the job above, a client can ask to start a job but not force a worker to finish. An inspector can read the store's exposed count without issuing commands.

```ts
const Client = Spec.project(Job, {
  commands: ['Start'],
  observations: ['phase'],
});
const Inspector = Spec.project(Job, {
  commands: [],
  observations: ['phase', 'store.count'],
});

const job = await Spec.build(Job());
const client = await Client.bind(job);
const inspector = await Inspector.bind(job);
const command = await client.decodeCommand({ name: 'Start' });
const observation = await inspector.decodeObservation({ phase: 'done', 'store.count': 1 });

type Command = Spec.Command<typeof Client>; // name: 'Start'
type Observation = Spec.Observation<typeof Client>; // phase: 'queued' | 'running' | 'done'
```

Use a string for a command without a payload. To require a payload, supply its name and a Standard Schema validator. Both forms can appear in the same list:

```ts
const Operator = Spec.project(Job, {
  commands: [{ name: 'Start', payload: Schema.struct({ id: Schema.natural() }) }, 'Finish'],
  observations: ['phase'],
});
const operator = await Operator.bind(job);
await operator.decodeCommand({ name: 'Start', payload: { id: 3 } });
await operator.decodeCommand({ name: 'Finish' });
```

The selection syntax changes only the projection. Requests are still objects with a `name`. A string selection rejects a `payload` field, even if its value is `undefined`. Payload schemas can decode asynchronously. They do not parameterize the model transition.

Commands and observations reject extra envelope fields. Decoded observations are frozen records without inherited properties, like trace states. Use `Object.hasOwn(observation, 'phase')`, not `observation.hasOwnProperty('phase')`. Private state and fragment operations are not automatically observable.

Binding checks that the selections belong to this instance. Decoding checks the data, not whether an action is currently enabled. Neither binding nor decoding runs the implementation or changes model checking.

Use an inline literal list or a fixed tuple such as `const keys = ['phase'] as const` for precise observation types. With a variable array (`Array<'phase'>`) or a conditional list (`flag ? ['phase'] : []`), the decoder still checks the actual selection, but its result is `unknown`. Narrow it before reading a field, for example with `typeof data === 'object' && data !== null && 'phase' in data && typeof data.phase === 'string'`.

## Check a model

Provision Java 21 and the official [TLC v1.8.0 JAR](https://github.com/tlaplus/tlaplus/releases/tag/v1.8.0) before running a check:

```sh
curl -fL https://github.com/tlaplus/tlaplus/releases/download/v1.8.0/tla2tools.jar -o tla2tools.jar
```

The `fudokit/checker/tlc` entry point is the Node.js provider. Importing `fudokit` alone does not pull Node’s process APIs into an authoring bundle. Fudo verifies SHA-256 `b6cd3c359d6b9f5ee8af6699fb8e0e87606cbbff644954fbe79fd8f4b68da6f7` and runs the verified bytes in an isolated temporary directory. It does not download executables or select a checker automatically. Supply the JAR path and Java executable to `Tlc.make`. To use an environment variable, read it in your entry point. The timeout applies separately to each checker process including JVM startup.

By default there is no timeout. Each query has its own budget. An aborted signal cancels the whole call, including any owned JVM. Fudo can stop waiting for an external validator but cannot force it to stop its own work.

Each use of a lazy instance builds once. Share a completed snapshot explicitly if two consumers must see the same model; this does not cache a verdict:

```ts
const model = await Spec.build(Counter({ limit: 10, stride: 1 }));
const results = await Promise.all([
  Spec.check(model, { checker, timeoutMs: 5_000 }),
  Spec.check(model, { checker, timeoutMs: 30_000 }),
]);
```

Bad inputs (`Spec.InputError`), invalid models (`Spec.InvalidModel`) and checker failures (`Spec.CheckerError`) reject the Promise. Cancellation preserves the signal's reason. A budget stop is an inconclusive result, not a checker failure.

`Passed` means TLC completed this instance without a safety failure, found every requested reachability witness and verified each progress property. It does not cover other inputs. `Violation` and `Deadlock` carry a trace starting with the initial state. Counts on early stops are observations, not graph sizes. A timeout makes that individual run `Inconclusive`. Computed values are checked by the generated `TypeOK` invariant, not filtered out. Its violation has `reason: 'schema'`, distinct from a user invariant with the same name.

For replay, save `report.safety`, `report.reachability` and `report.progress`. Replay each run separately using its `evidence`. The safety result remains available even if a progress violation takes precedence. In that case, `report.evidence` describes the failing progress run. On `Unreachable`, `report.targets` lists every confirmed miss. The summary evidence describes the first miss in declaration order. On `incomplete-obligation`, `kind` and `name` identify the first incomplete search whose evidence is shown.

Write `artifacts.module` and `artifacts.config` as `Model.tla` and `Model.cfg` in a fresh directory with the verified `tla2tools.jar`. Run `checker.command` there with the recorded JVM and timeout. Keep `artifacts.names` to translate variables, actions, properties and interned strings back to author names.

Use `Spec.terminal(Expr.eq(step, 2))` for intentional completion. It permits a state-preserving step only there. An earlier stall is a deadlock. Enabled ordinary work at the declared stop is a `terminal-overlap` violation. This does not require the stop to be reachable.

`Spec.reachable('AtLimit', Expr.eq(count, limit))` requires at least one matching state. See `report.reachability` for each witness, including matches at the initial state. An inconclusive target keeps the underlying finding in `stop`, including the reason and any counterexample trace. Each target runs in a separate JVM with the same per-process budget and a negated invariant to obtain a trace. The overall result prioritizes a safety violation or deadlock, then a confirmed progress violation or deadlock. If safety passed, a proven miss gives `Unreachable` even when another target or progress check timed out. Otherwise, any incomplete run makes the overall result `Inconclusive`. The main check still detects deadlocks and invariant failures. Only the separate witness search continues past stalled branches.

## Progress and fairness

```ts
// Entries in the returned rule list
[
  Spec.eventually('FirstReply', replied),
  Spec.leadsTo('EveryReply', { when: ready, eventually: replied }),
  Spec.stabilizes('CaughtUp', current),
];
```

The first rule requires a reply at least once on each behavior. The second requires a reply whenever the system is ready, now or later, with no deadline. If the system never becomes ready, that rule passes; use `Spec.reachable` to check the trigger separately. Stabilization requires the condition to stay true from some point onward.

There is no fairness by default. Set `fairness: 'weak'` on an action to rule out indefinitely skipping continuously enabled state-changing work. Use `'strong'` for work enabled infinitely often. Neither assumption guarantees connectivity. Each property runs separately. See `report.progress` for its verdict, fairness assumptions and evidence. A liveness violation includes a loop: `Stuttering` repeats the final state forever; `Cycle` names the action returning to the zero-based trace index `toIndex`.
