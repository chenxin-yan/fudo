# FudoKit

**One spec. Check the design. Test the implementation.**

Write a finite model in TypeScript, check its rules, then test a real implementation against it. A passing model check covers the chosen instance. A passing implementation test covers only the histories it observed.

## Try a model

Use Node.js 22.18 or later. We recommend TLA-ts for your first check. It runs in Node.js without Java:

```sh
mkdir example
cd example
npm init -y
npm pkg set type=module
npm install -D --save-exact fudokit@0.2.0 tla@0.0.24
```

Save this as `counter.ts` and run `node counter.ts`:

```ts
import { Schema, Spec } from 'fudokit';
import { TlaTs } from 'fudokit/checker';

const Counter = Spec.define('Counter', {
  state: { count: Schema.natural() },
  rules: ({ count }) => [
    Spec.init(count.eq(0)),
    Spec.action('Add', { when: count.lt(10), updates: [Spec.set(count, count.add(3))] }),
    Spec.terminal(count.gte(10)),
    Spec.invariant('WithinLimit', count.lte(10)),
  ],
});

const report = await Spec.check(Counter(), { checker: TlaTs.checker() });
console.log(report._tag);
if (report._tag === 'Violation') console.log(report.trace.map(step => step.state.count));
```

Expect `Violation`: the counter reaches `0 → 3 → 6 → 9 → 12`. Change `add(3)` to `add(1)` and rerun. The same rule now passes.

To use [official TLC](https://fudokit.com/docs/tlc#official-tlc-reference-checker), supply a trusted JAR through `TLA2TOOLS_JAR` or `Tlc.checker({ jar })` and install Java 21. Both providers default to 30 seconds per query and never switch engines automatically.

[Handbook](https://fudokit.com/docs) · [SQLite example](https://fudokit.com/docs/testing) · [Issues](https://github.com/chenxin-yan/fudokit/issues)
