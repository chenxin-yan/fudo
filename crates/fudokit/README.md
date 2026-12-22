# FudoKit for Rust

Check a Rust implementation against a finite TypeScript model from `cargo test`. The Rust driver runs in your test process. A local Node.js process loads the specification, generates scenarios and checks the observed histories. A pass covers only the executions tested.

## Set up the payment example

Use Rust 1.88 or newer and Node.js with TypeScript support (for example, Node 26). The crate's own SQLite tests require Rust 1.89 or newer.

Before both 0.1.0 packages are published, use a [source checkout](https://github.com/chenxin-yan/fudokit) next to your Rust project. In the checkout, use Node 26.14.0 and pnpm 12.9.0. Run `pnpm install --frozen-lockfile`, then `pnpm --filter fudokit pack --out "$PWD/../fudokit.tgz"`. In your project, run `npm install -D ../fudokit.tgz`. Add these entries to your `Cargo.toml`:

```toml
[dev-dependencies]
fudokit = { path = "../fudokit/crates/fudokit" }
serde_json = "1"
tokio = { version = "1", features = ["macros", "rt"] }
```

After publication, use `fudokit = "0.1"` instead of the path and install `fudokit@0.1.0` from npm instead of the tarball.

Set `"type": "module"` in your project's `package.json`. Copy [payment.ts](https://github.com/chenxin-yan/fudokit/blob/main/packages/fudokit/test/consumer/payment.ts), [payment.external.ts](https://github.com/chenxin-yan/fudokit/blob/main/packages/fudokit/test/consumer/payment.external.ts) and [scenario.json](https://github.com/chenxin-yan/fudokit/blob/main/packages/fudokit/test/fixtures/payment/scenario.json) into `tests/`. Only load trusted spec modules: Node executes their code.

For official TLC, install Java 21 and set `TLA2TOOLS_JAR` to the absolute path of the [official v1.8.0 JAR](https://github.com/tlaplus/tlaplus/releases/tag/v1.8.0). For the Java-free preview, install `tla@0.0.24` and replace `Tlc` with `TlaTs` in both the import and the checker call in `payment.external.ts`.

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
