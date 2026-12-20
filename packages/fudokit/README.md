# Fudo

Fudo is a formal verification toolkit in TypeScript and Effect. Describe how a system may behave and what must always hold in one specification, then use it for deterministic simulation, model checking with TLC and trace validation. The system you describe can be written in any language.

`fudokit` is in early development. You can build and check symbolic models. Simulation and implementation trace validation are not available yet.

```ts
import { Effect, Schema } from 'effect';
import { Expr, Spec, Tlc } from 'fudokit';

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

The callable definition exposes `.name` and `.inputSchema` without running the body. Use `Expr.and`, `Expr.or` and `Expr.not` for model logic. JavaScript sees expression objects as truthy, so `p && q` drops `p`. Pipes put the reference on the left: `count.pipe(Expr.sub(3))` means `count - 3`.

An action without `when` is unconditional. All its updates read the same pre-step state. Enabled actions are alternatives, not a sequence in declaration order.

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

Fudo verifies SHA-256 `b6cd3c359d6b9f5ee8af6699fb8e0e87606cbbff644954fbe79fd8f4b68da6f7` and runs the verified bytes in an isolated temporary directory. It does not download executables or select a checker automatically. Supply the JAR path and Java executable to `Tlc.layer`. To use an environment variable, read it in your entry point. The timeout applies separately to each checker process including JVM startup.

Keep the build as an Effect. To reuse a snapshot within one program, cache the build, not the verification:

```ts
const program = Effect.gen(function* () {
  const build = yield* Effect.cached(Counter({ limit: 10 }));
  return yield* Spec.check(build);
});
await Effect.runPromise(program.pipe(Effect.provide(checker)));
```

`Passed` means TLC completed this instance without a safety failure, found every requested reachability witness and verified each progress property. It does not cover other inputs. `Violation` and `Deadlock` carry a trace starting with the initial state. Counts on early stops are observations, not graph sizes. A timeout makes that individual run `Inconclusive`. No timeout applies by default. Interruption stops the JVM and interrupts the Effect. Model, evaluation and infrastructure errors fail the Effect instead. Computed values are checked by the generated `TypeOK` invariant, not filtered out. Its violation has `reason: 'schema'`, distinct from a user invariant with the same name.

For replay, save `report.safety`, `report.reachability` and `report.progress`. Replay each run separately using its `evidence`. The safety result remains available even if a progress violation takes precedence. In that case, `report.evidence` describes the failing progress run. On `Unreachable`, `report.targets` lists every confirmed miss. The summary evidence describes the first miss in declaration order. On `incomplete-obligation`, `kind` and `name` identify the first incomplete search whose evidence is shown.

Write `artifacts.module` and `artifacts.config` as `Model.tla` and `Model.cfg` in a fresh directory with the verified `tla2tools.jar`. Run `checker.command` there with the recorded JVM and timeout. Keep `artifacts.names` to translate variables, actions, properties and interned strings back to author names.

Use `yield* Spec.terminal(Expr.eq(step, 2))` for intentional completion. It permits a state-preserving step only there. An earlier stall is a deadlock. Enabled ordinary work at the declared stop is a `terminal-overlap` violation. This does not require the stop to be reachable.

`yield* Spec.reachable('AtLimit', Expr.eq(count, limit))` requires at least one matching state. See `report.reachability` for each witness, including matches at the initial state. Each target runs in a separate JVM with the same per-process budget and a negated invariant to obtain a trace. The overall result prioritizes a safety violation or deadlock, then a confirmed progress violation or deadlock. If safety passed, a proven miss gives `Unreachable` even when another target or progress check timed out. Otherwise, any incomplete run makes the overall result `Inconclusive`. The main check still detects deadlocks and invariant failures. Only the separate witness search continues past stalled branches.

## Progress and fairness

```ts
yield * Spec.eventually('FirstReply', replied);
yield * Spec.leadsTo('EveryReply', { when: ready, eventually: replied });
yield * Spec.stabilizes('CaughtUp', current);
```

The first rule requires a reply at least once on each behavior. The second requires a reply whenever the system is ready, now or later, with no deadline. If the system never becomes ready, that rule passes; use `Spec.reachable` to check the trigger separately. Stabilization requires the condition to stay true from some point onward.

There is no fairness by default. Set `fairness: 'weak'` on an action to rule out indefinitely skipping continuously enabled state-changing work. Use `'strong'` for work enabled infinitely often. Neither assumption guarantees connectivity. Each property runs separately. See `report.progress` for its verdict, fairness assumptions and evidence. A liveness violation includes a loop: `Stuttering` repeats the final state forever; `Cycle` names the action returning to the zero-based trace index `toIndex`.
