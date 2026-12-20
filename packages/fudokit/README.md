# Fudo

Fudo is a formal verification toolkit in TypeScript and Effect. Describe what a system can do and what must hold. The model can describe a system written in any language. A check verifies the model, not the implementation.

`fudokit` is in early development. Simulation and implementation trace validation are not available yet. To run this example, install `fudokit` and its `effect` peer, then [provision Java and TLC](#check-a-model).

```ts
import { Effect, Schema } from 'effect';
import { Expr, Spec } from 'fudokit';
import { Tlc } from 'fudokit/checker/tlc';

const Counter = Spec.define('Counter', Schema.Struct({ limit: Schema.Natural }), function* ({ limit }) {
  const count = yield* Spec.state('count', Schema.Natural);
  yield* Spec.init(Expr.eq(count, 0));
  yield* Spec.action('Increment', {
    when: Expr.lt(count, limit),
    updates: [Spec.set(count, Expr.add(count, 1))],
  });
  yield* Spec.action('Reset', { when: Expr.eq(count, limit), updates: [Spec.set(count, 0)] });
  yield* Spec.invariant('WithinLimit', Expr.lte(count, limit));
});

const check = Spec.check(Counter({ limit: 10 }), { timeoutMs: 30_000 });
const checker = Tlc.layer({ java: 'java', jar: './tla2tools.jar' });
const report = await Effect.runPromise(check.pipe(Effect.provide(checker)));
if (report._tag !== 'Passed') {
  throw new Error('Counter: ' + report._tag + ' (' + report.reason + ')');
}
// 1 initial state, 11 distinct states
```

`Counter({ limit: 10 })` describes a fresh build. Building alone neither executes the modeled actions nor starts Java. `Spec.check` composes the build with verification and requires `Checker`. Supply the Layer once at the edge, not inside your spec. A violation is a report, not an exception, so assert the verdict in tests. Reuse declaration code with `Effect.fn` or `Effect.gen`, not by sharing state references between builds. A foreign reference fails with `Spec.InvalidModel` and a path to the offending expression.

[Project and development guide](https://github.com/chenxin-yan/fudo)

## Import paths

Use `import { Expr, Spec } from 'fudokit'` for convenience. To keep the same namespaced syntax while letting bundlers drop unused members, import the modules directly:

```ts
import * as Expr from 'fudokit/expr';
import * as Spec from 'fudokit/spec';
```

Named imports like `import { eq } from 'fudokit/expr'` also work. Access members statically so bundlers can see which functions you use. A root namespace import can retain the entire namespace. Node does not tree-shake modules at runtime.

`fudokit/checker` exports the shared `Checker` service and its types, not the implementations. Import the official Node.js provider separately from `fudokit/checker/tlc`.

## Authoring

The callable definition exposes `.name` and `.inputSchema` without running the body. Both `Counter.name` and the built model’s `.name` retain the literal type `'Counter'` when the name is known statically. A dynamic string stays `string`. Omit the schema for a definition with no input: `Spec.define('Switch', function* () { ... })` uses `Schema.Void` and you call `Switch()`. To reuse one completed build inside an Effect program, use `const build = yield* Effect.cached(Counter({ limit: 10 }))` and then `yield* build` wherever you need the model.

Use direct calls for a single expression. These two forms build the same symbolic addition:

```ts
Expr.add(count, 1);
count.pipe(Expr.add(1));
```

For multiple operations, `count.pipe(Expr.add(1), Expr.lte(limit))` reads left to right and means `Expr.lte(Expr.add(count, 1), limit)`.

An action without `when` is unconditional. All its updates read the same pre-step state. Enabled actions are alternatives, not a sequence in declaration order.

## Choose the public commands and observations

Return the handles a driver needs. Leave out internal steps and private state. A body that returns nothing still builds a model, but declares no public interface. This extra return lets TypeScript retain names across fragments without a second list of names or a separate state schema.

```ts
const Id = Schema.Natural.pipe(Schema.brand('RequestId'));
const phases = Effect.fn('phases')(function* () {
  const phase = yield* Spec.state('phase', Schema.Literals(['ready', 'sent']));
  yield* Spec.init(Expr.eq(phase, 'ready'));
  yield* Spec.action('Expire', { updates: [Spec.set(phase, 'ready')] });
  return phase;
});

const Request = Spec.define('Request', function* () {
  const phase = yield* phases();
  const send = yield* Spec.action('Send', { updates: [Spec.set(phase, 'sent')] });
  return { commands: [{ action: send, payload: Id }], observations: [phase] };
});

type Command = Spec.Command<typeof Request>; // { readonly name: 'Send'; readonly payload: typeof Id.Type }
type Observation = Spec.Observation<typeof Request>; // { readonly phase: 'ready' | 'sent' }
const request = await Effect.runPromise(Request());
const command = await Effect.runPromise(request.decodeCommand({ name: 'Send', payload: 3 }));
const observation = await Effect.runPromise(request.decodeObservation({ phase: 'sent' }));
```

Omit `payload` for a command without arguments. The payload schema decodes command data. It does not add a parameter to the modeled transition or run a driver. Observations use decoded state values. The decoders reject unknown names, missing fields and invalid values with `Schema.SchemaError`.

Return fixed lists directly for completion. When TypeScript retains a variable key set or optional payload, the affected projection falls back to `unknown`. The other projection can stay precise. Decode external data with the concrete build and narrow the result before use. Each returned handle must belong to the build and appear only once.

For a conditional payload, put the condition **inside** the binding. In this declaration body, `flag` is a decoded JavaScript boolean, not a symbolic expression:

```ts
const binding = { action, ...(flag && { payload }) };
return { commands: [binding], observations: [on] };
```

This keeps the payload schema’s decoding services in the Effect requirements for both builds. Avoid `flag ? configured : plain` with prebuilt `{ action, payload }` and `{ action }` objects. TypeScript can widen the result to `{ action }` before Fudo sees it. Then neither the payload nor its required services are visible to the type checker, and decoding can fail at runtime.

## Avoid dropping a rule

Suppose `p` means a switch is off and `q` means it is on. `Expr.and(p, q)` can never hold. JavaScript treats both objects as truthy: `p && q` keeps only `q`, and `p || q` keeps only `p`. Both pass strict TypeScript and Effect diagnostics. `!p` produces a JavaScript boolean, which TypeScript rejects in `Spec.init` or `Spec.invariant`. Use `Expr.not(p)`. For three predicates, use `p.pipe(Expr.and(q), Expr.and(r))`. Pipes put the reference on the left: `count.pipe(Expr.sub(3))` means `count - 3`.

`Spec.invariant('Impossible', Expr.and(p, q))` alone also passes TypeScript but adds no invariant. Write `yield* Spec.invariant(...)`. To catch a missing `yield*` in a strict TypeScript 7 project with Effect 4, run:

```sh
pnpm add -D @effect/tsgo@0.76.2
pnpm exec effect-tsgo diagnostics --project tsconfig.json --lspconfig '{}' --format text --severity error
```

Look for `effect(floatingEffect)`. These diagnostics do not recover discarded operands.

## Scalar state and initial conditions

Use `Schema.Boolean`, `Schema.Int`, `Schema.Natural`, scalar literals or homogeneous literal sets for state. Integer comparisons and inclusive or exclusive bounds are supported. Input decoding can use transformations such as `Schema.NumberFromString`. Symbolic state rejects transformations and unknown checks.

Numeric literals in symbolic expressions, state schemas and bounds must be integers from `-2147483648` through `2147483647` (signed 32-bit, inclusive). This is a limit of the checker representation, not a search range. Fudo checks literal assignments against the schema at build time. It leaves computed values for the checker: `Expr.sub(0, 1)` assigned to a natural violates its schema, even in the first state. Arithmetic overflow is an evaluation error, not a schema violation. Values are never clipped or wrapped.

Every `Spec.init` condition must hold, including conditions from different fragments. Supply a fixed value or a finite choice such as `Expr.inSet(flag, [true, false])` or `Expr.inSet(a, Expr.range(0, 100))`. A dependent equality like `Expr.eq(b, Expr.sub(100, a))` can come first. Schemas do not supply initial values.

The build rejects missing choices and cycles without a finite starting point. It keeps conditions in declaration order. Only the TLA+ plan puts choices before dependent expressions. A finite plan need not have any solutions: `count = 0` and `count = 1` together admit no start. A completed search with no initial states means the model is invalid, not that verification passed.

## Check a model

Provision Java 21 and the official [TLC v1.8.0 JAR](https://github.com/tlaplus/tlaplus/releases/tag/v1.8.0) before running a check:

```sh
curl -fL https://github.com/tlaplus/tlaplus/releases/download/v1.8.0/tla2tools.jar -o tla2tools.jar
```

The `fudokit/checker/tlc` entry point is the Node.js provider. Importing `fudokit` alone does not pull Node’s process APIs into an authoring bundle. Fudo verifies SHA-256 `b6cd3c359d6b9f5ee8af6699fb8e0e87606cbbff644954fbe79fd8f4b68da6f7` and runs the verified bytes in an isolated temporary directory. It does not download executables or select a checker automatically. Supply the JAR path and Java executable to `Tlc.layer`. To use an environment variable, read it in your entry point. The timeout applies separately to each checker process including JVM startup.

Each execution of the build creates a new snapshot. To check the same snapshot with two different per-query budgets, cache the build within the program, not the verification:

```ts
const program = Effect.gen(function* () {
  const build = yield* Effect.cached(Counter({ limit: 10 }));
  return yield* Effect.all([Spec.check(build, { timeoutMs: 5000 }), Spec.check(build, { timeoutMs: 30_000 })]);
});
await Effect.runPromise(program.pipe(Effect.provide(checker)));
```

`Passed` means TLC completed this instance without a safety failure, found every requested reachability witness and verified each progress property. It does not cover other inputs. `Violation` and `Deadlock` carry a trace starting with the initial state. Counts on early stops are observations, not graph sizes. A timeout makes that individual run `Inconclusive`. No timeout applies by default. Interruption stops the JVM and interrupts the Effect. Model, evaluation and infrastructure errors fail the Effect instead. Computed values are checked by the generated `TypeOK` invariant, not filtered out. Its violation has `reason: 'schema'`, distinct from a user invariant with the same name.

For replay, save `report.safety`, `report.reachability` and `report.progress`. Replay each run separately using its `evidence`. The safety result remains available even if a progress violation takes precedence. In that case, `report.evidence` describes the failing progress run. On `Unreachable`, `report.targets` lists every confirmed miss. The summary evidence describes the first miss in declaration order. On `incomplete-obligation`, `kind` and `name` identify the first incomplete search whose evidence is shown.

Write `artifacts.module` and `artifacts.config` as `Model.tla` and `Model.cfg` in a fresh directory with the verified `tla2tools.jar`. Run `checker.command` there with the recorded JVM and timeout. Keep `artifacts.names` to translate variables, actions, properties and interned strings back to author names.

Use `yield* Spec.terminal(Expr.eq(step, 2))` for intentional completion. It permits a state-preserving step only there. An earlier stall is a deadlock. Enabled ordinary work at the declared stop is a `terminal-overlap` violation. This does not require the stop to be reachable.

`yield* Spec.reachable('AtLimit', Expr.eq(count, limit))` requires at least one matching state. See `report.reachability` for each witness, including matches at the initial state. An inconclusive target keeps the underlying finding in `stop`, including the reason and any counterexample trace. Each target runs in a separate JVM with the same per-process budget and a negated invariant to obtain a trace. The overall result prioritizes a safety violation or deadlock, then a confirmed progress violation or deadlock. If safety passed, a proven miss gives `Unreachable` even when another target or progress check timed out. Otherwise, any incomplete run makes the overall result `Inconclusive`. The main check still detects deadlocks and invariant failures. Only the separate witness search continues past stalled branches.

## Progress and fairness

```ts
yield * Spec.eventually('FirstReply', replied);
yield * Spec.leadsTo('EveryReply', { when: ready, eventually: replied });
yield * Spec.stabilizes('CaughtUp', current);
```

The first rule requires a reply at least once on each behavior. The second requires a reply whenever the system is ready, now or later, with no deadline. If the system never becomes ready, that rule passes; use `Spec.reachable` to check the trigger separately. Stabilization requires the condition to stay true from some point onward.

There is no fairness by default. Set `fairness: 'weak'` on an action to rule out indefinitely skipping continuously enabled state-changing work. Use `'strong'` for work enabled infinitely often. Neither assumption guarantees connectivity. Each property runs separately. See `report.progress` for its verdict, fairness assumptions and evidence. A liveness violation includes a loop: `Stuttering` repeats the final state forever; `Cycle` names the action returning to the zero-based trace index `toIndex`.
