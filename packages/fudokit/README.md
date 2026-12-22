# FudoKit

**One spec. Check the design. Test the implementation.**

Write a finite model in TypeScript, check its rules, then test a real implementation against it. A passing model check covers the chosen instance. A passing implementation test covers only the histories it observed.

## Try a model

Use Node.js 22.18 or later. Install the 0.1.0 release with `npm install -D fudokit@0.1.0` once it is available. If npm still serves only the `0.0.0` placeholder, build a local preview instead. From a fresh directory with Git, **Node 26.14.0** and **pnpm 12.9.0**:

```sh
git clone https://github.com/chenxin-yan/fudokit.git
cd fudokit
git checkout --detach ad323f28ae8c53ad098ea388a2b1f070f9dbfcca
pnpm install --frozen-lockfile
pnpm --filter fudokit pack --out "$PWD/../fudokit.tgz"
cd ..
mkdir example
cd example
npm init -y
npm install -D ../fudokit.tgz
```

For official TLC, install Java 21 and download the verified version into your project:

```sh
curl -fL https://github.com/tlaplus/tlaplus/releases/download/v1.8.0/tla2tools.jar -o tla2tools.jar
```

Save this as `counter.mts` next to the JAR and run `node counter.mts`:

```ts
import { Schema, Spec } from 'fudokit';
import { Tlc } from 'fudokit/checker';

const Counter = Spec.define('Counter', {
  state: { count: Schema.natural() },
  rules: ({ count }) => [
    Spec.init(count.eq(0)),
    Spec.action('Add', { when: count.lt(10), updates: [Spec.set(count, count.add(3))] }),
    Spec.terminal(count.gte(10)),
    Spec.invariant('WithinLimit', count.lte(10)),
  ],
});

const report = await Spec.check(Counter(), { checker: Tlc.checker() });
console.log(report._tag);
if (report._tag === 'Violation') console.log(report.trace.map(step => step.state.count));
```

Expect `Violation`: the counter reaches `0 → 3 → 6 → 9 → 12`. Change `add(3)` to `add(1)` and rerun. The same rule now passes.

For the Java-free preview, run `npm install -D tla@0.0.24`, import `TlaTs` instead of `Tlc` and call `TlaTs.checker()`. Both providers default to 30 seconds per query and never switch engines automatically.

[Handbook source](https://github.com/chenxin-yan/fudokit/tree/main/apps/web/content/docs) · [SQLite example](https://github.com/chenxin-yan/fudokit/tree/main/packages/fudokit/test/consumer) · [Issues](https://github.com/chenxin-yan/fudokit/issues)
