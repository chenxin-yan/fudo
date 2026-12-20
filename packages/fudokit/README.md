# Fudo

Fudo is a formal verification toolkit in TypeScript and Effect. Describe how a system may behave and what must always hold in one specification, then use it for deterministic simulation, model checking with TLC and trace validation. The system you describe can be written in any language.

`fudokit` is in early development. You can build and check symbolic models. Simulation and implementation trace validation are not available yet.

```ts
import { Effect, Schema } from 'effect';
import { Expr, Spec } from 'fudokit';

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

const model = await Effect.runPromise(Counter({ limit: 10 }));
```

Each run decodes the input and collects declarations in a fresh model. It does not execute the actions or start Java. Reuse declaration code with `Effect.fn` or `Effect.gen`, not by sharing state references between builds. A foreign reference fails with `Spec.InvalidModel` and a path to the offending expression.

[Project and development guide](https://github.com/chenxin-yan/fudo)

The callable definition exposes `.name` and `.inputSchema` without running the body. Use `Expr.and`, `Expr.or` and `Expr.not` for model logic. JavaScript sees expression objects as truthy, so `p && q` drops `p`. Pipes put the reference on the left: `count.pipe(Expr.sub(3))` means `count - 3`.

An action without `when` is unconditional. All its updates read the same pre-step state. Enabled actions are alternatives, not a sequence in declaration order.

Use `Schema.Boolean`, `Schema.Int`, `Schema.Natural`, scalar literals or homogeneous literal sets for state. Integer comparisons and inclusive or exclusive bounds are supported. Symbolic state rejects transformations and unknown checks. Numeric literals must fit a signed 32-bit integer.

Every `Spec.init` condition must hold. Supply a fixed value or a finite choice such as `Expr.inSet(flag, [true, false])` or `Expr.inSet(a, Expr.range(0, 100))`. A dependent equality like `Expr.eq(b, Expr.sub(100, a))` can come first. Schemas do not supply initial values.

## Check a model

Provision Java 21 and the official [TLC v1.8.0 JAR](https://github.com/tlaplus/tlaplus/releases/tag/v1.8.0) before running a check:

```sh
curl -fL https://github.com/tlaplus/tlaplus/releases/download/v1.8.0/tla2tools.jar -o tla2tools.jar
export TLA2TOOLS_JAR="$PWD/tla2tools.jar"
```

Fudo verifies SHA-256 `b6cd3c359d6b9f5ee8af6699fb8e0e87606cbbff644954fbe79fd8f4b68da6f7` and runs the verified bytes in an isolated temporary directory. It does not download executables. Override `jar` and `java` paths in check options if needed.

```ts
const report = await Effect.runPromise(Spec.check(Counter({ limit: 10 }), { timeoutMs: 30_000 }));
// Passed: 1 initial state, 11 distinct states
```

`Passed` means TLC completed this instance without a safety failure, found every requested reachability witness and verified each progress property. It does not cover other inputs. `Violation` and `Deadlock` carry a trace starting with the initial state. Counts on early stops are observations, not graph sizes. A timeout makes that individual run `Inconclusive`. No timeout applies by default. Interruption stops the JVM and interrupts the Effect. Model, evaluation and infrastructure errors fail the Effect instead. Computed values are checked by the generated `TypeOK` invariant, not filtered out. Its violation has `reason: 'schema'`, distinct from a user invariant with the same name.

For replay, save `report.safety`, `report.reachability` and `report.progress`. Replay each run separately using its `evidence`. The safety result remains available even if a progress violation takes precedence. In that case, `report.evidence` describes the failing progress run. Write `artifacts.module` and `artifacts.config` as `Model.tla` and `Model.cfg` in a fresh directory with the verified `tla2tools.jar`. Run `checker.command` there with the recorded JVM and timeout. Keep `artifacts.names` to translate variables, actions, properties and interned strings back to author names.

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
