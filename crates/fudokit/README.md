# FudoKit for Rust

Check a Rust implementation against a finite TypeScript model from `cargo test`. The Rust driver runs in your test process. A local Node.js process loads the specification, generates scenarios and checks the observed histories. A pass covers only the executions tested.

## Set up the payment example

Use Rust 1.88 or later and Node.js 22.18 or later. The SQLite example in the [Rust guide](https://fudokit.com/docs/rust) requires Rust 1.89 or later.

Install the Node.js bridge in the project containing your TypeScript specification:

```sh
npm install -D fudokit@0.1.0
```

Add the Rust adapter and the test dependencies to `Cargo.toml`:

```toml
[dev-dependencies]
fudokit = "0.1.0"
serde_json = "1"
tokio = { version = "1", features = ["macros", "rt"] }
```

Set `"type": "module"` in your project's `package.json`. Copy [payment.ts](https://github.com/chenxin-yan/fudokit/blob/main/packages/fudokit/test/consumer/payment.ts), [payment.external.ts](https://github.com/chenxin-yan/fudokit/blob/main/packages/fudokit/test/consumer/payment.external.ts) and [scenario.json](https://github.com/chenxin-yan/fudokit/blob/main/packages/fudokit/test/fixtures/payment/scenario.json) into `tests/`. Only load trusted spec modules: Node executes their code.

For official TLC, install Java 21 and set `TLA2TOOLS_JAR` to the absolute path of the [TLC JAR required by the FudoKit 0.1.0 bridge](https://github.com/chenxin-yan/fudokit/blob/main/apps/web/content/docs/tlc.mdx#official-tlc-reference-checker). For TLA-ts without Java, run `npm install -D --save-exact tla@0.0.24` and replace `Tlc` with `TlaTs` in both the import and the checker call in `payment.external.ts`.

## Check retries

Put this in `tests/payment.rs`. The model allows a lost reply but forbids a second debit. This in-memory driver handles one payment ID. Its revision and supported controls match the TypeScript capabilities.

```rust,no_run,test_harness
use fudokit::{Context, Driver, Request, Result, Runner};
use serde_json::{Value, json};

const SPEC: &str = "tests/payment.external.ts";

#[derive(Default)]
struct Payment {
    commits: u8,
    replied: bool,
}

impl Driver for Payment {
    const REVISION: &'static str = "payment-42/1";
    type Command = ();
    type Outcome = &'static str;
    type Observation = Value;

    fn decode(req: Request<'_>) -> Result<()> {
        if req.name != "Pay"
            || req.payload.and_then(Value::as_str) != Some("42")
            || !matches!(
                (req.attempt, req.control),
                (1 | 2, None) | (1, Some("afterMutation" | "dropReply"))
            )
        {
            return Err("unsupported payment request".into());
        }
        Ok(())
    }

    async fn setup() -> Result<Self> {
        Ok(Self::default())
    }

    async fn execute(&mut self, (): (), ctx: &mut Context<'_>) -> Result<Self::Outcome> {
        self.replied = false;
        if self.commits == 0 {
            self.commits += 1;
            if ctx.control() == Some("afterMutation") {
                self.commits -= 1; // Roll back the interrupted debit.
                ctx.fired();
                return Ok("Interrupted");
            }
        }
        if ctx.control() == Some("dropReply") {
            ctx.fired();
            return Ok("LostReply");
        }
        self.replied = true;
        Ok("Respond")
    }

    async fn observe(&mut self) -> Result<Value> {
        Ok(json!({
            "commits": self.commits,
            "receipt": if self.commits == 0 { "none" } else { "r1" },
            "reply": if self.replied { "r1" } else { "none" },
        }))
    }
}

#[tokio::test]
async fn generated_cases() -> Result<()> {
    fudokit::assert::<Payment>(SPEC).await
}

#[tokio::test]
async fn retry_after_lost_reply() -> Result<()> {
    let saved = std::fs::read_to_string("tests/scenario.json")?;
    Runner::new(SPEC)
        .replay::<Payment>(&saved)
        .await?
        .ensure_passed()
}
```

Run `cargo test --test payment`. Both tests should pass. Remove the `self.commits == 0` guard to see the checker catch a second debit on retry. For a real database example, see the [SQLite driver](https://github.com/chenxin-yan/fudokit/blob/main/crates/fudokit/tests/sqlite.rs).

`Runner::check` and `Runner::replay` can return `Ok(report)` on a mismatch. Inspect `report.executions` to save a scenario, then call `report.ensure_passed()` to fail the test on any verdict other than `Passed`. The standalone `fudokit::run` records a history without a checker. **It does not verify conformance.**
