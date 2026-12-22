# Fudo

Fudo checks finite models in TypeScript with official TLC and tests real implementations against the same specification. Application code needs neither Fudo nor Effect.

A model check verifies one finite instance of the specification. An implementation test checks finite observed executions against that specification. Neither result proves all executions of an implementation.

Install `fudokit` as a development dependency and [provision Java 21 and TLC v1.8.0](#operator-setup-and-timeouts).

```ts
import { Schema, Spec } from 'fudokit';
import { Tlc } from 'fudokit/checker';

const Counter = Spec.define('Counter', {
  input: Schema.struct({ limit: Schema.natural(), stride: Schema.natural() }),
  state: { count: Schema.natural() },
  rules: ({ count }, { limit, stride }) => [
    Spec.init(count.eq(0)),
    Spec.action('Increment', {
      when: count.lt(limit),
      updates: [Spec.set(count, count.add(stride))],
    }),
    Spec.action('Reset', { when: count.gte(limit), updates: [Spec.set(count, 0)] }),
    Spec.invariant('WithinLimit', count.lte(limit)),
  ],
});

const checker = Tlc.checker();
await Spec.assert(Counter({ limit: 10, stride: 1 }), { checker });
// 1 initial state, 11 distinct states
```

Change `stride` to 3 and TLC reports `WithinLimit` failing at `0 → 3 → 6 → 9 → 12`. With `Spec.check`, negative findings resolve the Promise; inspect `_tag` or use `Spec.assert` in tests that require a pass.

[Project and development guide](https://github.com/chenxin-yan/fudo)

## Authoring

The root exports `Spec`, `Expr` and `Schema`. Named imports from `fudokit/spec`, `fudokit/expr` (`and`, `or`, `not`, `implies`, `range`, `value`) and `fudokit/schema` let bundlers tree-shake unused standalone helpers and schemas; expression methods remain on the symbolic expression core rather than tree-shaking individually. The checker contract and both providers live at `fudokit/checker`, and implementation testing at `fudokit/testing`. Authoring entry points do not import Node, test runner, or JVM APIs.

`Counter.name` and `Counter.inputSchema` are available without a build. Calling the definition creates a lazy instance. Omit `input` and call the definition without arguments for a fixed model. `rules(state, input, parts)` receives symbolic state references, decoded input and any fragment views. Return the declarations in a list. They describe the model; their order does not schedule its actions.

Put `parts` before `rules` so TypeScript infers the mounted views before typing the rules callback. If `rules` comes first, annotate the input of `parts`, for example `parts: (count: number) => ({ nodes: Spec.each(count, Store) })`. Otherwise TypeScript can widen the mounted state and action names.

State handles, exposed reads (`Spec.read`) and expression values provide methods for equality (`.eq`, `.neq`), finite membership (`.inSet(values)` or numeric `.inSet(Expr.range(lo, hi))`), arithmetic (`.add`, `.sub`, `.mul`) and numeric comparisons (`.lt`, `.lte`, `.gt`, `.gte`). Chained calls group left-to-right rather than by operator precedence: `a.add(b).mul(c)` means `(a + b) * c`, so nest calls explicitly as `a.add(b.mul(c))` when you want `a + (b * c)`. For a concrete value on the left, write `Expr.value(100).sub(a)` for `100 - a`. You can also lift an existing `Expr.Operand`.

Two symbolic values must have the same domain for equality. Prefer `count.eq(0)` or `phase.eq('ready')`. If you need the literal on the left, specify the domain: `Expr.value<number>(0).eq(count)`. Without `<number>`, the lifted value has the narrower type `Expr.Expr<0>`.

In a generic helper, type a right-hand state or read as `Expr.Expr<T>` when comparing it with `Expr.value<T>(expected)`. For example, `const rhs: Expr.Expr<T> = actual;` lets `Expr.value<T>(expected).eq(rhs)` keep the original operand order. TypeScript can otherwise reject a matching `Spec.State<T>` or `Spec.Read<T>`.

Expression methods are pure and do not mutate state: `count.add(1)` only returns a symbolic expression, while `Spec.set(count, count.add(1))` records the next-state assignment in an action’s `updates` array. All updates in one action read the same previous state simultaneously, so `[Spec.set(a, b), Spec.set(b, a)]` swaps `a` and `b` rather than running one write before the next.

Boolean combinators stay standalone functions rather than methods: `Expr.and(p, q, ...rest)` and `Expr.or(p, q, ...rest)` take two or more operands (left-folded), alongside `Expr.not(p)` and `Expr.implies(p, q)`. When reducing a nonempty array of expressions, use `conditions.reduce((a, b) => Expr.and(a, b))`, not `conditions.reduce(Expr.and)`: `reduce` also passes an index and the array. JavaScript sees truthy objects: `p && q` keeps only `q`, `p || q` keeps only `p` and `!p` produces a raw Boolean. TypeScript can reject the Boolean but cannot recover a discarded operand or a rule missing from the returned list.

## Inputs and state

`input` accepts [Standard Schema v1](https://standardschema.dev/schema), including asynchronous transformations. The caller supplies encoded data. Rules see the decoded value. Use pure validators: Fudo requests validation once per build but a validator can retry its own transformations. Third-party validators control their own excess field policies.

`Schema.struct` requires exactly its declared fields. Its decoded records, like the state handles and fragment views passed to `rules`, have no object prototype. Use `Object.hasOwn(record, key)` to check membership. A computed name may be absent even if its value type is known.

Symbolic `state` needs constraints Fudo can translate exactly. Use `Schema.boolean()`, `Schema.natural()`, `Schema.integer()`, inclusive bounds such as `Schema.integer({ min: 1, max: 5 })`, or `Schema.literals('queued', 'done')`. These domains also validate concrete values. `Schema.struct` is an input helper, not a symbolic domain. Opaque checks and transformations do not become TLA+ simply because a validator can export JSON Schema.

Numeric literals in symbolic expressions and domains must fit signed 32-bit integers. This is a checker limit, not a search range. Invalid literal assignments fail during construction. Computed out-of-domain values remain visible as schema violations, even in an initial state. Arithmetic overflow is an evaluation failure.

All `Spec.init` predicates hold together. Supply a fixed value or finite choices such as `count.inSet(Expr.range(0, 10))`. Schema bounds do not select initial states. Collecting all constraints before computing the TLA+ binding order lets dependent equalities appear first. Unbound cycles and missing sources fail at build time. A completed search that finds no initial states is an invalid model.

## Private fragments

```ts
const Store = Spec.fragment({
  state: { saved: Schema.natural() },
  rules: ({ saved }) => [Spec.init(saved.eq(0))],
  expose: ({ saved }) => ({
    count: Spec.read(saved),
    save: () => Spec.set(saved, saved.add(1)),
  }),
});

const Job = Spec.define('Job', {
  state: { phase: Schema.literals('queued', 'running', 'done') },
  parts: () => ({ store: Store }),
  rules: ({ phase }, _, { store }) => [
    Spec.init(phase.eq('queued')),
    Spec.action('Start', { when: phase.eq('queued'), updates: [Spec.set(phase, 'running')] }),
    Spec.action('Finish', {
      when: phase.eq('running'),
      updates: [Spec.set(phase, 'done'), store.save()],
    }),
    Spec.invariant('SavedOnce', store.count.lte(1)),
    Spec.terminal(phase.eq('done')),
    Spec.reachable('Finished', phase.eq('done')),
  ],
});
```

`Spec.read` gives the parent a read-only expression. An operation such as `store.save()` returns an update. The parent can combine it with another update in one atomic action without a direct write handle. All updates read the same previous state. An action without `when` is unconditional. If a read is optional, narrow it before using it as a guard. An explicit `when: undefined` is invalid, even on a copied action.

Expose reads and operations separately. Use `Spec.read(field)` for a guard and return `Spec.set(field, value)` from an operation. Put the guard on the parent action, for example `Spec.action('Close', { when: gate.ready, updates: [gate.close()] })`. Do not attach properties to operations or updates. Only the owning fragment’s operations can supply private writes to a parent.

Mount repeated fragments with `parts: ({ replicas }) => ({ nodes: Spec.each(replicas, Replica) })`. Each copy has its own state, actions and fairness. For a zero-based index validated by `Schema.natural()`, use `const node = nodes.at(selected);` and check `if (!node) throw new RangeError('Unknown replica');` before calling an operation. Unlike `nodes[selected]`, `.at()` requires that check even without TypeScript’s `noUncheckedIndexedAccess`. A concrete loop constructs a finite model; it is not symbolic quantification. Never reuse state handles across builds.

## Assert a result or inspect a trace

Use `await Spec.assert(instance, { checker })` in a test that requires a pass. It runs the checker once and throws `Spec.VerificationError` with the failing `report` on violation, deadlock, unreachable target, or inconclusive result. Input (`Spec.InputError`), model (`Spec.InvalidModel`), checker (`Spec.CheckerError`), and cancellation errors propagate unchanged rather than turning into assertion findings.

When a test expects a negative finding, call `Spec.check` directly instead of catching `Spec.VerificationError`. TypeScript cannot tie a `catch` binding to the model that threw, so `Spec.check` preserves precise model-specific types without casting or rerunning the checker:

```ts
// Passing regression test
await Spec.assert(Counter({ limit: 10, stride: 1 }), { checker });

// Expected violation with typed trace inspection
const broken = await Spec.check(Counter({ limit: 10, stride: 3 }), { checker });
if (broken._tag !== 'Violation' || broken.reason !== 'invariant' || broken.property !== 'WithinLimit') {
  throw new Error(`Expected WithinLimit violation, got ${broken._tag}`);
}
const counts = broken.trace.map(step => step.state.count); // [0, 3, 6, 9, 12]
```

A witness or counterexample starts with a state and no incoming action. Subsequent steps carry the action that produced the state. The full model trace preserves private fields: `step.state.store.saved` uses the original field, not its exposed alias `count`. State records are frozen dictionaries without inherited properties. Use `Object.hasOwn` to check for an optional field. Repeated fragments form arrays with runtime lengths. Use `Spec.StateOf<typeof Job>`, `Spec.ActionOf<typeof Job>` and `Spec.Report<typeof Job>` for the model types. Narrow a finding by reason: a schema counterexample preserves the offending scalar rather than claiming a valid domain value.

## Choose a boundary for an implementation

A model action describes a possible transition. A projection selects what an implementation boundary can call (`commands`) and read (`observations`). For decoding only, supply `commands` and `observations`:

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
const client = await Client(job);
const inspector = await Inspector(job);
const command = await client.decodeCommand({ name: 'Start' });
const observation = await inspector.decodeObservation({ phase: 'done', 'store.count': 1 });

type Command = Spec.Command<typeof Client>; // { readonly name: 'Start'; readonly payload?: never }
type Observation = Spec.Observation<typeof Client>; // { readonly phase: 'queued' | 'running' | 'done' }
```

Specifications take inputs. Projections take instances. For a parameterless specification, `await Client()` is shorthand for `await Client(Job())`. Each call builds a fresh snapshot unless you pass one from `Spec.build`, as above. For a parameterized specification, pass the input to the specification first: `await CounterClient(Counter({ limit: 10, stride: 1 }))`.

Use a string for a command without a payload. To require a payload, supply its name and a Standard Schema validator:

```ts
const Operator = Spec.project(Job, {
  commands: [{ name: 'Start', payload: Schema.struct({ id: Schema.natural() }) }, 'Finish'],
  observations: ['phase'],
});
const operator = await Operator();
await operator.decodeCommand({ name: 'Start', payload: { id: 3 } });
await operator.decodeCommand({ name: 'Finish' });
```

Requests are objects with a `name`. A bare string command rejects a `payload` field, even if its value is `undefined`. Payload schemas can decode asynchronously; they validate wire data and do not parameterize the symbolic transition. Commands and observations reject extra fields. Decoded observations are frozen null-prototype objects. Private state and fragment operations are not automatically observable.

Use an inline literal list or `as const` tuple for precise observation types. With a variable array or conditional list, the decoder still checks the actual selection, but its static result type is `unknown`.

### Conformance projections

To drive an implementation and validate histories with `fudokit/testing`, add `outcomes`, `hidden`, `excluded`, and `observeAt` to `Spec.project`:

- `outcomes`: maps every selected command to its list of completion actions, or `'atomic'` when the command action itself is the boundary (its outcome name is the command name).
- `hidden`: internal model actions permitted to occur without a driver command (for example, durable commits or background expiry).
- `excluded`: model actions that are forbidden during tests from this boundary (for example, an admin cancel action from a guest perspective).
- `observeAt`: `'outcome'` matches the observation immediately after the completion action; `'after'` allows intervening `hidden` work between completion and the observation read.

Every action in the concrete model instance must be classified into exactly one role (command, completion outcome, `hidden`, or `excluded`). Unselected actions are never inferred as hidden work. Only root actions can be commands or outcomes; private fragment actions can be `hidden` or `excluded`.

## Test an implementation

`fudokit/testing` connects a checked model and conformance projection to an ordinary TypeScript driver without changing production code or requiring a specific test runner.

The [runnable SQLite example](https://github.com/chenxin-yan/fudo/tree/main/packages/fudokit/test/consumer) uses these files:

- `billing.ts` contains the application with a split write (`pay`) and a transaction (`transactional`). Neither imports FudoKit.
- `payment.ts` defines a finite contract and the `Client` projection. Its input validator accepts only the wire value `"42"` and gives the handler a number.
- `sqlite.ts` implements `Cases.Driver<typeof Client>`. A fresh session per scenario owns its database and receipt IDs.
- `workflow.ts` defines the shared Vitest suite. `workflow.tlc.test.ts` and `workflow.tla-ts.test.ts` run it with their respective checkers.

With the model and driver next to the test, the passing test is:

```ts
import { Tlc } from 'fudokit/checker';
import * as Cases from 'fudokit/testing';
import { test } from 'vitest';

import { pay, transactional } from './billing.ts';
import { bounds, capabilities, Client, Payment } from './payment.ts';
import { sqlitePayments } from './sqlite.ts';

const checker = Tlc.checker();
const options = { checker, projection: Client };

test('payment retries', { timeout: 30_000 }, async ({ signal }) => {
  await Cases.assert(Payment(), {
    ...options,
    driver: sqlitePayments(transactional),
    signal,
    generate: { maxCommands: 2, maxCases: 8, endOn: ['Respond'] },
  });
});
```

The generator selects four inputs: one payment, a repeat, an interrupted payment followed by a retry, and a lost reply followed by a retry. For a regression test, inspect a broken run and replay the same inputs after changing only the handler:

```ts
test('recover from an interrupted debit', { timeout: 60_000 }, async ({ signal }) => {
  const broken = await Cases.check(Payment(), {
    ...options,
    signal,
    driver: sqlitePayments(pay),
    generate: bounds,
  });
  const failure = broken.cases.find(c => c.status === 'Mismatch');
  if (!failure || failure.validation?._tag !== 'Mismatch' || failure.validation.index !== 1) {
    throw new Error('Expected a split write at the first observation after Pay');
  }
  const saved = Cases.canonical(failure.scenario);
  await Cases.assert(Payment(), {
    ...options,
    signal,
    driver: sqlitePayments(transactional),
    cases: [saved],
  });
});
```

To decide whether a failure reproduced, compare the original mismatch with the replay's `validation`: check the index, reason and observed values for the same saved scenario. A different boundary is a different failure. An incomplete check or driver error cannot establish that the defect was fixed. Save original evidence separately; a scenario never carries an expected result.

### Write a driver

Declare `revision`, finite wire `inputs`, requested `controls` and `supportedControls` separately from `setup({ signal })`. A control names the command, eligible one-based `attempts`, and optionally an outcome to `aim` for during generation. By default a control is required. Set `required: false` if a proven unreachable path is acceptable. A missing hook for a reachable path still leaves a coverage gap.

Use `satisfies Cases.Driver<typeof Client>` on the adapter to type handler parameters before passing it to the suite. TypeScript may widen an async handler's result to `Promise<string>`; use a literal return such as `return 'Respond' as const`.

A session returns `{ commands, observe, close }`. All methods can be synchronous or return Promises.

- A payload command receives the decoded value and a context. A bare command receives only the context. Return the actual completion name. Call `context.fired()` exactly once at the requested injection point, not when reading `context.control`.
- `observe(null)` reads the initial state. After each attempt, `observe({ outcome, attempt })` reads one coherent snapshot. Count durable debits independently of receipts; reopen SQLite and share a per-session mapping between stored and returned UUIDs.
- Clean up partial acquisition if setup fails. Once setup succeeds, the suite awaits `close()` even on failure. Issue only operations that are safe on isolated resources even if a legal branch takes you somewhere unexpected.

### External implementations

Use `Cases.generate` with static capabilities and send the resulting scenarios to your own process. Then call `Cases.validate` with the scenario and its returned history. Neither operation calls `setup`. Check each verdict, including generation, before using the result. See the [Rust exchange](https://github.com/chenxin-yan/fudo/tree/main/packages/fudokit/test/fixtures/payment).

```ts
const generated = await Cases.generate(Payment(), { ...options, driver: capabilities, generate: bounds });
if (generated._tag !== 'Passed') throw new Error(generated._tag);
for (const scenario of generated.scenarios) {
  const history = await runExternalProcess(Cases.canonical(scenario)); // your transport
  const result = await Cases.validate(Payment(), { ...options, driver: capabilities, scenario, history });
  if (result._tag !== 'Passed') throw new Error(result._tag);
}
```

### Suite verdicts and errors

`Cases.check`, `Cases.generate`, and `Cases.validate` build and check the model snapshot once before opening any driver session. If the model does not pass or input preparation finds a coverage gap, no application session opens. The report lists prepared cases as `Unattempted`.

Every call returns a typed `Report` with `_tag`:

- `'Passed'`: the model passed and the requested operation completed. Generation alone establishes input coverage, not an application result. For a suite, every selected case ran and matched.
- `'Mismatch'`: a completed history search proved an observed execution is impossible in the model. `result.validation` reports the earliest impossible observation (`index`, where `0` is the initial observation), `observed`, and `previous` witness when `index > 0`.
- `'Incomplete'`: required coverage was not met (for example, `maxCases` truncated the input set, a required control was unsupported or unreachable within bounds, or a legal observed branch no longer admitted the next generated request as `status: 'Unavailable'`). See `report.gaps`.
- `'Inconclusive'`: the model check, generation search, full history check, or mismatch localization timed out or stopped early.
- `'ModelFailed'`: the model check itself returned `Violation`, `Deadlock`, or `Unreachable`. See `report.model`.
- `'InvalidInput'`: malformed scenario/history data, unauthorized command or control, incompatible identity/revision, or invalid model/options (`report.cause`).
- `'Error'`: driver setup, handler, observer, cleanup, or checker infrastructure failure (`report.cause`).
- `'Cancelled'`: aborted via `signal`. Before execution or during a checker call, `report.cause` is the signal reason. When a session has evidence to preserve, it is a driver error with the reason in `cause` and the completed observations in `initial` and `attempts`.

Execution stops on the first mismatch, infrastructure error, inconclusive result, or cancellation. Remaining cases keep `status: 'Unattempted'`; a stopped suite never claims full coverage. `Cases.assert` resolves to `void` only on `'Passed'` and otherwise throws `Cases.CaseError` retaining the same `report` without rerunning any checker query.

## Portable artifacts (v1)

Wire versions are independent of the npm package version. FudoKit rejects unknown formats and versions. Use strict UTF-8 JSON with a maximum nesting depth of 128:

- `scenario/1`: replayable wire inputs and planned controls only.
- `history/1`: correlated initial observation and ordered attempts with actual outcomes, fired controls, and observed state.
- `model-evidence/1`: separate model-only witnesses and counterexamples. It is opt-in and contains private model state; never mix it into application scenarios or histories.

Example `scenario/1`:

```json
{
  "format": "scenario/1",
  "instanceId": "<64-char lowercase SHA-256 hex>",
  "projectionId": "<64-char lowercase SHA-256 hex>",
  "revision": "payment-42/1",
  "steps": [
    { "command": { "name": "Pay", "payload": "42" }, "control": "dropReply" },
    { "command": { "name": "Pay", "payload": "42" }, "control": null }
  ]
}
```

Example `history/1`:

```json
{
  "format": "history/1",
  "instanceId": "<64-char lowercase SHA-256 hex>",
  "projectionId": "<64-char lowercase SHA-256 hex>",
  "revision": "payment-42/1",
  "scenarioId": "<64-char lowercase SHA-256 hex>",
  "initial": { "commits": 0, "receipt": "none", "reply": "none" },
  "attempts": [
    {
      "attempt": 1,
      "command": { "name": "Pay", "payload": "42" },
      "outcome": "LostReply",
      "fired": "dropReply",
      "observed": { "commits": 1, "receipt": "r1", "reply": "none" }
    },
    {
      "attempt": 2,
      "command": { "name": "Pay", "payload": "42" },
      "outcome": "Respond",
      "fired": null,
      "observed": { "commits": 1, "receipt": "r1", "reply": "r1" }
    }
  ]
}
```

Artifact guarantees and rules:

- **Portable model inputs**: the original instance argument must also be portable JSON. Use a missing optional key rather than explicit `undefined`, and scale fractions to integers. These restrictions apply to replay identity, not ordinary `Spec.check` calls.
- **Canonical identity**: `Cases.canonical(value)` produces [RFC 8785](https://www.rfc-editor.org/rfc/rfc8785.html) canonical JSON. `instanceId` hashes the concrete model input and symbolic structure (excluding TLA+ formatting and application binaries). `projectionId` hashes the selected observation paths, `observeAt`, `outcomes`, `payloads`, `hidden`, `excluded`, and `revision`. `Cases.scenarioId(scenario)` hashes the full `scenario/1` document, and every `history/1` must cite that exact `scenarioId`.
- **Trusted codec `revision`**: no hash can inspect an opaque JavaScript validator, ID normalizer, or fault hook. Bump `driver.revision` whenever a payload codec, observation mapping, or control meaning changes. Changing only application code keeps strict replay compatible; changing the model (even an invariant), concrete model input, projection, or `revision` invalidates strict replay.
- **Strict JSON parsing**: `Cases.parse(textOrBytes)` requires valid UTF-8 without a BOM, rejects duplicate object keys before object conversion, rejects invalid Unicode and trailing data, and accepts safe integers only (no fractional or exponent numbers). All required observation fields must be present; represent absence explicitly (such as `'none'`), never by omitting a key.
- **Wire payloads preserved**: scenarios store only authorized original wire payloads, never decoded JavaScript objects, observed outcomes, private state, executable paths, or provider selection. Each consuming runtime decodes the wire payload once per execution. Digests identify compatibility, not authorization: trusted test code always supplies the checker, driver, and any external executable.
- **No secrets**: use synthetic inputs (such as `"42"`). Never place credentials, tokens, or sensitive user data into portable scenarios or histories. Persistence is explicit and FudoKit does not silently redact replay-essential fields.

## Operator setup and timeouts

Provision Java 21 and the official [TLC v1.8.0 JAR](https://github.com/tlaplus/tlaplus/releases/tag/v1.8.0) before running a check:

```sh
curl -fL https://github.com/tlaplus/tlaplus/releases/download/v1.8.0/tla2tools.jar -o tla2tools.jar
```

The `fudokit/checker` entry point is the Node.js provider. The separate `fudokit/testing` utilities also require Node.js for hashing and byte decoding. Importing `fudokit` alone does not pull Node’s process APIs into an authoring bundle. Fudo verifies SHA-256 `b6cd3c359d6b9f5ee8af6699fb8e0e87606cbbff644954fbe79fd8f4b68da6f7` and runs the verified bytes in an isolated temporary directory. It does not download executables or select a checker automatically. For each path, `Tlc.checker({ java, jar })` uses the explicit option first, then `TLC_JAVA` or `TLA2TOOLS_JAR`, then `java` on PATH or `./tla2tools.jar` in the working directory. The factory reads the environment when called. It does not open the JAR or start Java until a check runs.

### Java-free TLA-ts preview

For Node.js tests without Java, install the exact optional peer with `pnpm add -D tla@0.0.24`. Keep your model and change the checker at the call site:

```ts
import { TlaTs } from 'fudokit/checker';

const preview = TlaTs.checker();
await Spec.assert(Counter({ limit: 10, stride: 1 }), { checker: preview });
```

Use the same checker in `Cases.check` or `Cases.assert`. TLC users do not need `tla`. If your test runner bundles dependencies, leave `fudokit` external so Node can locate its worker file. Both providers consume the same generated TLA+ module and configuration. TLA-ts runs the [programmatic checker](https://tla-ts.com/docs/api), not the TypeScript translator. There is no automatic fallback. Missing or mismatched installations, unsupported queries and evaluation failures reject with `Spec.CheckerError`.

| Shared controls                                                                       | Official TLC v1.8.0           | TLA-ts 0.0.24 |
| ------------------------------------------------------------------------------------- | ----------------------------- | ------------- |
| Finite scalar models, signed integer bounds, scoped fragments, labeled transitions    | Reference                     | Preview       |
| Safety, deadlock, terminal overlap, reachability witnesses and completed misses       | Reference                     | Preview       |
| Eventuality, stabilization, leads-to, weak and strong fairness, cycles and stuttering | Reference                     | Preview       |
| Bounded generation, ordered history validation, SQLite failure and saved replay       | Reference                     | Preview       |
| Empty initial set / arithmetic overflow                                               | Invalid model / checker error | Same          |

This matrix covers FudoKit's generated queries, not arbitrary TLA+ or general equivalence. See [TLA-ts compatibility notes](https://tla-ts.com/docs/tlc-compatibility). Traversal order, diagnostics and the chosen counterexample may differ. For example, both engines can report a successful search with zero initial states. FudoKit rejects that result. An early violation may have no final initial-state count.

Each TLA-ts query runs in a separate Node worker. For `evidence._tag === 'TlaTs'`, `evidence.native` is the JSON result (absent on timeout). The evidence includes the original artifacts and the pinned version and search settings. To reproduce a completed search with `tla.check`, use `artifacts.module` as `source`, `artifacts.config` as `config`, one worker, seed `1n`, fingerprint polynomial 0, `version: 'master'` (the engine's compatibility mode), `livenessCheck: 'final'` and `isFingerprintDistanceSkipped: true`. Use official TLC to confirm results before relying on this preview.

### Timeouts and cancellation

Distinguish the two timeouts carefully:

- **`timeoutMs` on `Spec.check` / `Cases.check`**: applies separately to **each** query, including JVM or worker startup. Both built-in checkers default to 30 seconds per query. Set `timeoutMs: 120_000` for a two-minute budget, for example. This does not set a deadline for the whole suite. A budget stop produces an `Inconclusive` result, not a `CheckerError`.
- **Test-runner timeout**: with TLC, a `Cases.check` suite runs multiple sequential processes (for example, the four-case payment suite runs 1 model check, up to 5 generation queries, and 4 history queries — 10 JVM launches total). Vitest’s default 5-second test timeout is too short for a multi-query suite. Set an explicit per-test timeout (such as `{ timeout: 30_000 }`) and pass the test’s `signal` (`AbortSignal`) so cancellation stops the whole suite cleanly.

An aborted `signal` stops scheduling new queries and cases and terminates the active JVM process or TLA-ts worker. For driver code, cancellation is cooperative: FudoKit awaits in-flight handler or observer calls and still runs `session.close()` once in `finally`, preserving the abort reason and any secondary cleanup error. It cannot forcibly interrupt synchronous SQLite calls or arbitrary JavaScript promises.

### Troubleshooting

- **Test timed out:** check `report.queries`. Give the test time for the whole suite and pass its signal. A checker timeout instead returns `Inconclusive` and limits one process.
- **Wrong JAR digest:** use the official v1.8.0 release file, not a locally built or repackaged JAR. Check that your Java executable runs Java 21.
- **Incompatible replay identity:** compare the model inputs, projection, obligations and mapping revision. Generate new cases for the new contract. Keep the old artifact and evidence intact.
- **Incomplete:** inspect `report.gaps`. Supply missing hooks, check the requested outcomes and increase the case cap if the enumeration was truncated.

### Snapshots, obligations, and replay evidence

Each use of a lazy instance builds once. Share a completed snapshot explicitly if two consumers must see the same model; this does not cache a verdict:

```ts
const model = await Spec.build(Counter({ limit: 10, stride: 1 }));
const results = await Promise.all([
  Spec.check(model, { checker, timeoutMs: 5_000 }),
  Spec.check(model, { checker, timeoutMs: 120_000 }),
]);
```

In `Spec.check`, bad inputs (`Spec.InputError`), invalid models (`Spec.InvalidModel`), and checker failures (`Spec.CheckerError`) reject the Promise, and cancellation preserves the signal’s reason.

`Passed` in `Spec.check` means TLC completed this instance without a safety failure, found every requested reachability witness, and verified each progress property. It does not cover other inputs. `Violation` and `Deadlock` carry a trace starting with the initial state. Counts on early stops are observations, not graph sizes. Computed values are checked by the generated `TypeOK` invariant, not filtered out; its violation has `reason: 'schema'`, distinct from a user invariant with the same name.

For native TLC replay, save `report.safety`, `report.reachability`, and `report.progress`. Replay each run separately using its `evidence`. Write `artifacts.module` and `artifacts.config` as `Model.tla` and `Model.cfg` in a fresh directory with the verified `tla2tools.jar`, run `checker.command` there with the recorded JVM and timeout, and keep `artifacts.names` to map identifiers and interned strings back to author names.

Use `Spec.terminal(step.eq(2))` for intentional completion. It permits a state-preserving step only there. An earlier stall is a deadlock. Enabled ordinary work at the declared stop is a `terminal-overlap` violation. This does not require the stop to be reachable.

`Spec.reachable('AtLimit', count.eq(limit))` requires at least one matching state. See `report.reachability` for each witness, including matches at the initial state. An inconclusive target keeps the underlying finding in `stop`, including the reason and any counterexample trace. Each target runs in a separate JVM with the same per-process budget and a negated invariant to obtain a trace. The overall result prioritizes a safety violation or deadlock, then a confirmed progress violation or deadlock. If safety passed, a proven miss gives `Unreachable` even when another target or progress check timed out. Otherwise, any incomplete run makes the overall result `Inconclusive`.

## Limits and query accounting

Keep these boundaries in mind when interpreting results:

- **Distinct claims**: a passing `Spec.check` verifies one finite model instance; a passing `Cases.check` shows that the observed executions of bounded generated (or saved) inputs matched that model. Neither proves liveness of an implementation or all possible executions, inputs, or schedules.
- **Generation bounds**: `generate: { maxCommands, maxCases, endOn? }` deterministically enumerates distinct controllable command/control sequences up to `maxCommands` (ordered by length, then canonical input). `endOn` filters which sequences are selected for testing; it does not restrict which legal outcomes the implementation may return during validation. At `maxCases`, FudoKit searches for one more distinct sequence and reports `Incomplete` if more exist; a truncated set never passes silently. Incomplete searches keep the query evidence but return no executable subset, because the first cases the checker discovers depend on traversal order.
- **Hidden work is not control**: declaring a model action in `hidden` lets history validation accept it between boundaries, but generation never assumes the driver can trigger hidden work. To require exercising a branch such as expiry or a lost reply, declare a control and implement a hook in the driver.
- **Faults are not physical crashes**: injecting an exception or dropping a reply in a driver tests the modeled failure boundary, not power loss or kernel/filesystem corruption.
- **Query accounting**: `report.queries` counts checker calls by `{ model, generation, history, localization }`. The model is checked once per suite, not per case. Saved-case replay (`cases: [...]`) performs `0` generation queries. History validation checks the full sequence first (1 query); on a confirmed miss over `n` attempts, it binary-searches prefixes from `Init` using at most `ceil(log2(n + 1))` queries, plus at most 1 request-only query to distinguish an unavailable continuation (`Unavailable`) from a bad outcome or observation (`Mismatch`).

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
