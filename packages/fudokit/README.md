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

The callable definition exposes `.name` and `.inputSchema` without running the body. Both `Counter.name` and the built model’s `.name` retain the literal type `'Counter'` when the name is known statically. A dynamic string stays `string`. Omit the schema for a definition with no input: `Spec.define('Switch', function* () { ... })` uses `Schema.Void` and you call `Switch()`. To reuse one completed build inside an Effect program, use `const build = yield* Effect.cached(Counter({ limit: 10 }))` and then `yield* build` wherever you need the model.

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
