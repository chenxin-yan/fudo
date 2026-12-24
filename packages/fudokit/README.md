# FudoKit

**One spec. Check the design. Test the implementation.**

Write a finite model in TypeScript, check its rules, then test a real implementation against it. A passing model check covers the chosen instance. A passing implementation test covers only the histories it observed.

## Try a model

Use Node.js 22.18 or later. Create a project and install FudoKit from npm:

```sh
mkdir example
cd example
npm init -y
npm pkg set type=module
npm install -D fudokit@0.1.0
```

For official TLC, install JDK 21. Extract the JAR that FudoKit 0.1.0 verifies from the TLA+ project's versioned extension archive without installing the extension:

```sh
curl -fLsS https://open-vsx.org/api/tlaplus/vscode-ide/2026.12.160236/file/tlaplus.vscode-ide-2026.12.160236.vsix -o tools.vsix
jar xf tools.vsix extension/tools/tla2tools.jar
cp extension/tools/tla2tools.jar ./tla2tools.jar
```

Save this as `counter.ts` next to the JAR and run `node counter.ts`:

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

For TLA-ts without Java, run `npm install -D --save-exact tla@0.0.24`, import `TlaTs` instead of `Tlc` and call `TlaTs.checker()`. Both providers default to 30 seconds per query and never switch engines automatically.

[Handbook](https://fudokit.com/docs) · [SQLite example](https://fudokit.com/docs/testing) · [Issues](https://github.com/chenxin-yan/fudokit/issues)
