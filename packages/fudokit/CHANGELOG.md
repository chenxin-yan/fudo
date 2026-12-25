# fudokit

## 0.2.0

### Minor Changes

- [#94](https://github.com/chenxin-yan/fudokit/pull/94) [`795546d`](https://github.com/chenxin-yan/fudokit/commit/795546dd8f461092e9557b9da63c66e42b9906c6) Thanks [@chenxin-yan](https://github.com/chenxin-yan)! - Start with TLA-ts: install `tla@0.0.24` and pass `TlaTs.checker()`. Checker selection remains explicit.
  
  For official TLC, supply a trusted JAR with `Tlc.checker({ jar })` or `TLA2TOOLS_JAR`. FudoKit no longer searches for `./tla2tools.jar` or enforces one JAR digest. Verify your JAR before use. For replay, use `evidence.checker.sha256` and the reported `version` instead of the removed `release` field.

## 0.1.0

### Minor Changes

- [#74](https://github.com/chenxin-yan/fudokit/pull/74) [`294ee92`](https://github.com/chenxin-yan/fudokit/commit/294ee9254ae4ee8cbcd8b41b15154d2d49c4994a) Thanks [@chenxin-yan](https://github.com/chenxin-yan)! - Replace standalone value operators and expression pipes with methods: write `count.add(1).lte(limit)` instead of `Expr.lte(Expr.add(count, 1), limit)`. Use `Expr.and(p, q, ...rest)` and `Expr.or(p, q, ...rest)` for two or more conditions, grouped from the left. Pass both arguments to `Expr.implies` directly.

- [#75](https://github.com/chenxin-yan/fudokit/pull/75) [`55c2546`](https://github.com/chenxin-yan/fudokit/commit/55c2546cf6453c4090394c7a7518e2942409580e) Thanks [@chenxin-yan](https://github.com/chenxin-yan)! - Call a projection directly: replace `await Client.bind(payment)` with `await Client(payment)`. Pass an instance from the matching specification or an existing `Spec.build` snapshot. Use `await Client()` only for parameterless specifications. Pass inputs to the specification, not the projection. In implementation tests, keep passing `projection: Client` to the runner.

- [#77](https://github.com/chenxin-yan/fudokit/pull/77) [`ad323f2`](https://github.com/chenxin-yan/fudokit/commit/ad323f28ae8c53ad098ea388a2b1f070f9dbfcca) Thanks [@chenxin-yan](https://github.com/chenxin-yan)! - TLC and TLA-ts now default to 30 seconds per query. Pass `timeoutMs` to override the budget. A timed-out query is inconclusive. On POSIX, TLC now preserves `..` after a directory symlink when opening the JAR and recording its path.

- [#66](https://github.com/chenxin-yan/fudokit/pull/66) [`7a578d8`](https://github.com/chenxin-yan/fudokit/commit/7a578d82d5c5fe02f55574a45710fe99fc50c03e) Thanks [@chenxin-yan](https://github.com/chenxin-yan)! - Extend `Spec.project` with explicit command outcomes, observation timing and roles for hidden and excluded actions. Existing decoder-only projections keep their behavior.

- [#72](https://github.com/chenxin-yan/fudokit/pull/72) [`ad21991`](https://github.com/chenxin-yan/fudokit/commit/ad21991797a9d498e8db6b3a3846b674c018bad5) Thanks [@chenxin-yan](https://github.com/chenxin-yan)! - Import `Tlc` from `fudokit/checker` and call `Tlc.checker()` for official TLC. Explicit `java` and `jar` options override `TLC_JAVA` and `TLA2TOOLS_JAR`, which default to `java` on PATH and `./tla2tools.jar`. Checks still verify the pinned JAR and never download it.

- [#67](https://github.com/chenxin-yan/fudokit/pull/67) [`8eb915a`](https://github.com/chenxin-yan/fudokit/commit/8eb915a0735b6535bbb3dc0d72814838a7c80ba2) Thanks [@chenxin-yan](https://github.com/chenxin-yan)! - Use `Spec.project` to define the command, completion and observation boundaries of an implementation. Generate bounded tests with `fudokit/testing`, run them against a TypeScript adapter, or validate histories recorded in another language. Inspect the first mismatch and replay saved inputs against a fix. This checks finite observations, not every execution of the application.

- [#78](https://github.com/chenxin-yan/fudokit/pull/78) [`0e0e3f8`](https://github.com/chenxin-yan/fudokit/commit/0e0e3f8d2fe2fd2524479f69e32073ae5f1d943d) Thanks [@chenxin-yan](https://github.com/chenxin-yan)! - Export the types used by inferred testing helpers from `fudokit/testing`. Consumers can emit declarations for helpers that return parsed JSON, scenario steps, history attempts or validation diagnostics, without referring to private build chunks.

- [#32](https://github.com/chenxin-yan/fudokit/pull/32) [`da771a2`](https://github.com/chenxin-yan/fudokit/commit/da771a2ba8fadac127fb972f3b2cf13b10d597c1) Thanks [@chenxin-yan](https://github.com/chenxin-yan)! - Check temporal properties independently with explicit fairness and distinguish cycles from stuttering.

- [#57](https://github.com/chenxin-yan/fudokit/pull/57) [`69bea92`](https://github.com/chenxin-yan/fudokit/commit/69bea926f6582d39c9ba6261c0949196f650fbbf) Thanks [@chenxin-yan](https://github.com/chenxin-yan)! - Select typed commands and observations independently of model checking with `Spec.project`. Call a projection with an instance to validate request payloads and observed values without running an implementation.

- [#31](https://github.com/chenxin-yan/fudokit/pull/31) [`fc74e93`](https://github.com/chenxin-yan/fudokit/commit/fc74e93cbb0d725f5843b17e9a841de43a98fe5e) Thanks [@chenxin-yan](https://github.com/chenxin-yan)! - Check named reachability targets independently and return witness traces.

- [#80](https://github.com/chenxin-yan/fudokit/pull/80) [`50b122b`](https://github.com/chenxin-yan/fudokit/commit/50b122bada84a35a67781f3574761248bda88ade) Thanks [@chenxin-yan](https://github.com/chenxin-yan)! - Generated implementation suites now report `Incomplete` if a required control never produces its declared `aim` on a matching attempt. Other legal outcomes are not mismatches. Optional aims, generation without execution and replay of specific saved cases do not require suite-wide outcome coverage.

- [#70](https://github.com/chenxin-yan/fudokit/pull/70) [`dbe498f`](https://github.com/chenxin-yan/fudokit/commit/dbe498f836a5a0e78f720b037b2cbd4aae0cc03c) Thanks [@chenxin-yan](https://github.com/chenxin-yan)! - Add `Cases.external` and the Node bridge used by the Rust test adapter. An external suite checks one model snapshot, exchanges authorized v1 scenarios and histories, and supports saved-case replay.

- [#27](https://github.com/chenxin-yan/fudokit/pull/27) [`30e922a`](https://github.com/chenxin-yan/fudokit/commit/30e922a94b377bed35970302372d7062919b9c0a) Thanks [@chenxin-yan](https://github.com/chenxin-yan)! - Validate supported scalar state schemas and plan finite initial choices across fragments.

- [#26](https://github.com/chenxin-yan/fudokit/pull/26) [`d77861a`](https://github.com/chenxin-yan/fudokit/commit/d77861a361516014151c8c629c6708ecd77b5e31) Thanks [@chenxin-yan](https://github.com/chenxin-yan)! - Build isolated models in TypeScript with symbolic expressions, private fragments and simultaneous updates. Declare state domains separately from concrete input validation.

- [#30](https://github.com/chenxin-yan/fudokit/pull/30) [`d108d9d`](https://github.com/chenxin-yan/fudokit/commit/d108d9d4767a469ff9437a040b4a7d11a0a3e3fd) Thanks [@chenxin-yan](https://github.com/chenxin-yan)! - Distinguish intentional workflow completion from deadlock and flag enabled actions at declared stops.

- [#77](https://github.com/chenxin-yan/fudokit/pull/77) [`ad323f2`](https://github.com/chenxin-yan/fudokit/commit/ad323f28ae8c53ad098ea388a2b1f070f9dbfcca) Thanks [@chenxin-yan](https://github.com/chenxin-yan)! - Check generated TLA+ without Java using the opt-in `TlaTs.checker()` from `fudokit/checker` and the exact optional peer `tla@0.0.24`. Each query runs in its own cancellable Node worker. Narrow `evidence._tag` to `'Tlc'` or `'TlaTs'` before reading provider-specific details. Official TLC remains the reference; no provider falls back to another.

- [#29](https://github.com/chenxin-yan/fudokit/pull/29) [`2cacfc4`](https://github.com/chenxin-yan/fudokit/commit/2cacfc43035cfece1cd1098958764c4d35d722ad) Thanks [@chenxin-yan](https://github.com/chenxin-yan)! - Check scalar specifications with `Spec.check` and an explicit `Tlc.checker()` from `fudokit/checker`. Return typed findings and replay evidence from the pinned official TLC release.

- [#56](https://github.com/chenxin-yan/fudokit/pull/56) [`fd6fdb5`](https://github.com/chenxin-yan/fudokit/commit/fd6fdb5538cf6df9b4b14a2065919efa83cf8864) Thanks [@chenxin-yan](https://github.com/chenxin-yan)! - Read typed full-model traces, including private state and per-instance fairness. Use `Spec.assert(instance, { checker })` to fail a test on any non-passing report.

- [#55](https://github.com/chenxin-yan/fudokit/pull/55) [`a425f54`](https://github.com/chenxin-yan/fudokit/commit/a425f545e0d7cfde76a75301074f832ade9a76af) Thanks [@chenxin-yan](https://github.com/chenxin-yan)! - Define models with `Spec.define(name, { input, state, rules })`. Use Fudo domains for state, Standard Schema for inputs and `await Spec.check(instance, { checker: Tlc.checker() })` for verification. This replaces the prerelease generator and Effect Layer API.

- [#73](https://github.com/chenxin-yan/fudokit/pull/73) [`7a2f1b3`](https://github.com/chenxin-yan/fudokit/commit/7a2f1b36af26039c9d525048770bc6f2a9a34352) Thanks [@chenxin-yan](https://github.com/chenxin-yan)! - Use typed methods on state handles, read-only views and expressions: `count.add(1).lte(limit)`, `phase.eq('busy')` and `receipt.neq('none')`. Use `Expr.value(100).sub(balance)` for a literal on the left. Updates still use `Spec.set` and read the same pre-state.

### Patch Changes

- [#79](https://github.com/chenxin-yan/fudokit/pull/79) [`e0dc2c5`](https://github.com/chenxin-yan/fudokit/commit/e0dc2c55d13226f3ae2f7e4773cddcb381060888) Thanks [@chenxin-yan](https://github.com/chenxin-yan)! - Report invalid observations consistently as `InvalidInput`, with the source, observation index and field. Keep an observer that throws distinct from an invalid snapshot and a well-formed mismatch. When a later query fails, inspect `ModelCheckError.partial` or `HistoryCheckError.partial` for completed searches. A failed query still fails the check.

- [#84](https://github.com/chenxin-yan/fudokit/pull/84) [`4a08e77`](https://github.com/chenxin-yan/fudokit/commit/4a08e771f95590c3fa18e57f425e8e3be78a2041) Thanks [@chenxin-yan](https://github.com/chenxin-yan)! - Show the full command sequence and selected controls in TypeScript and Rust mismatch messages. Identify the failing command or initial state and the observation index without printing payloads, observed values or replay instructions.
  
  `CaseError.report` is now non-enumerable so Node does not print it on uncaught errors. JSON serialization returns only the name and message, keeping the report out of Vitest's GitHub Actions annotations. Read `error.report` directly for full evidence.

- [#54](https://github.com/chenxin-yan/fudokit/pull/54) [`8f2a87d`](https://github.com/chenxin-yan/fudokit/commit/8f2a87d340f9f2cbe704de6ed40f1a96bd8eea51) Thanks [@chenxin-yan](https://github.com/chenxin-yan)! - Use native cancellation and explicit process cleanup when invoking the pinned TLC checker. Preserve the distinction between an interrupted call, a timeout and a checker failure.

- [#68](https://github.com/chenxin-yan/fudokit/pull/68) [`62dfd42`](https://github.com/chenxin-yan/fudokit/commit/62dfd423c58f61b69d5a05c52ad9ebc536884696) Thanks [@chenxin-yan](https://github.com/chenxin-yan)! - Identify the failed model obligation in implementation suite assertion errors. A nonpassing model still stops the suite before the application opens.
