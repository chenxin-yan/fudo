# Payment interchange fixture

`scenario.json` asks for two calls to `Pay` for the same synthetic request. The wire ID is always the string `"42"`. TypeScript decodes it to the number `42`; Rust accepts just that string and needs only one receipt slot. Both keep the encoded command in the history. The caller cannot choose a receipt or invoke a commit.

Each process starts empty. An attempt ends when `Pay` completes, before the next call. `control` is required: `null` means no intervention. On the first attempt only, `afterMutation` discards the pending mutation (`Interrupted`), and `dropReply` saves the receipt but suppresses delivery (`LostReply`). A normal call returns the saved receipt (`Respond`). Rust uses memory, not SQLite. This checks interchange, not crash recovery.

`history.json` is one legal result. It records the initial observation and then each one-based attempt, command, outcome, fired control and observation. `commits` counts durable debits. `"none"` means no receipt or no reply; a missing field is invalid. A different receipt is legal in another run, but a retry must reuse the same receipt without another debit.

Rust pins the instance, projection and mapping revision to the compiled-in scenario. It hashes the whole received scenario, not the fixture bytes. Compact JSON with sorted keys works here because all allowed keys and strings are fixed ASCII and the only other scalar is `null`. This is not a general canonicalizer. Use only synthetic data; a digest does not authorize execution.

If this contract changes, keep old failures separate. Generate a new suite and select the scenario with `dropReply` then a normal retry. Check the encoded commands, replace `scenario.json`, rebuild the Rust executable, and capture its output as `history.json`. Inspect the observations before accepting the new pair. Never patch only the digest of an old failure.

## Run both stages

Normal TypeScript consumers do not need Cargo. For the live checks, set `TLA2TOOLS_JAR` as described in the [checker setup guide](../../../../../apps/web/content/docs/tlc.mdx#official-tlc-reference-checker) and start at the repository root:

```sh
cd packages/fudokit/test/fixtures/payment/rust
cargo test --locked
cargo build --locked
fixture="$(cd "${CARGO_TARGET_DIR:-target}/debug" && pwd)/payment-fixture"
cd ../../../..
pnpm build
FUDOKIT_PAYMENT_FIXTURE="$fixture" pnpm exec vp test run test/consumer/interchange.test.ts
```

Stage A uses the saved pair independently of generation. Stage B sends all four bounded inputs to Rust and validates the returned histories against the same payment projection with TLC. The test selects the binary, never the input. It sends one JSON scenario on stdin and reads one JSON history from stdout. A nonzero exit fails the exchange before model validation. Invalid data and a well-formed but impossible execution are separate findings.
