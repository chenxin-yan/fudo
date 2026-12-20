# Fudo

Fudo is a formal verification toolkit in TypeScript and Effect. Describe how a system may behave and what must always hold in one specification, then use it for deterministic simulation, model checking with TLC and trace validation. The system you describe can be written in any language.

`fudokit` is in early development. You can build a symbolic model. Simulation, model checking and trace validation are not available yet.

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
