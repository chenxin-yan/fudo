#[path = "support/billing.rs"]
mod billing;

use fudokit::{Context, Driver, Request, Result, Runner, Verdict};
use rusqlite::{Connection, OptionalExtension};
use serde::Serialize;
use tempfile::TempDir;

const SPEC: &str = "../../packages/fudokit/test/consumer/payment.external.ts";

struct Payments<const TRANSACTION: bool> {
    directory: TempDir,
    receipt: Option<String>,
    reply: Option<String>,
}

#[derive(Serialize)]
enum Outcome {
    Interrupted,
    LostReply,
    Respond,
}

#[derive(Serialize)]
struct Observation {
    commits: i64,
    receipt: &'static str,
    reply: &'static str,
}

impl<const TRANSACTION: bool> Payments<TRANSACTION> {
    fn open(&self) -> Result<Connection> {
        Ok(Connection::open(
            self.directory.path().join("payments.sqlite"),
        )?)
    }

    fn token(&mut self, id: Option<&str>) -> &'static str {
        match id {
            None => "none",
            Some(id) if self.receipt.get_or_insert_with(|| id.to_owned()) == id => "r1",
            Some(_) => "r2",
        }
    }
}

impl<const TRANSACTION: bool> Driver for Payments<TRANSACTION> {
    const REVISION: &'static str = "payment-42/1";
    type Command = i64;
    type Outcome = Outcome;
    type Observation = Observation;

    fn decode(request: Request<'_>) -> Result<i64> {
        if request.name != "Pay"
            || request.attempt > 2
            || !matches!(
                (request.control, request.attempt),
                (None, _) | (Some("afterMutation" | "dropReply"), 1)
            )
        {
            return Err("unrecognized payment request or intervention".into());
        }
        let id = request
            .payload
            .and_then(|v| v.as_str())
            .filter(|v| *v == "42")
            .ok_or("unsupported payment ID")?;
        Ok(id.parse()?)
    }

    async fn setup() -> Result<Self> {
        let session = Self {
            directory: tempfile::tempdir()?,
            receipt: None,
            reply: None,
        };
        session.open()?.execute_batch(
            "CREATE TABLE ledger (id INTEGER NOT NULL);
             CREATE TABLE receipts (id INTEGER PRIMARY KEY, receipt TEXT NOT NULL);",
        )?;
        Ok(session)
    }

    async fn execute(&mut self, id: i64, ctx: &mut Context<'_>) -> Result<Outcome> {
        let mut db = self.open()?;
        self.reply = None;
        if ctx.control() == Some("afterMutation") {
            // Only this connection sees the trigger. It fires only after the application posts a debit.
            db.execute_batch(
                "CREATE TEMP TRIGGER interrupt BEFORE INSERT ON receipts
                WHEN EXISTS(SELECT 1 FROM ledger WHERE id=NEW.id)
                BEGIN SELECT RAISE(ABORT, 'test interruption'); END;",
            )?;
        }
        let result = if TRANSACTION {
            billing::transactional(&mut db, id)
        } else {
            billing::pay(&db, id)
        };
        match result {
            Err(rusqlite::Error::SqliteFailure(_, Some(message)))
                if ctx.control() == Some("afterMutation") && message == "test interruption" =>
            {
                ctx.fired();
                Ok(Outcome::Interrupted)
            }
            Err(error) => Err(error.into()),
            Ok(_) if ctx.control() == Some("dropReply") => {
                ctx.fired();
                Ok(Outcome::LostReply)
            }
            Ok(receipt) => {
                self.reply = Some(receipt);
                Ok(Outcome::Respond)
            }
        }
    }

    async fn observe(&mut self) -> Result<Observation> {
        let db = self.open()?;
        let commits = db.query_row("SELECT COUNT(*) FROM ledger", [], |row| row.get(0))?;
        let saved: Option<String> = db
            .query_row("SELECT receipt FROM receipts WHERE id=42", [], |row| {
                row.get(0)
            })
            .optional()?;
        let reply = self.reply.take();
        Ok(Observation {
            commits,
            receipt: self.token(saved.as_deref()),
            reply: self.token(reply.as_deref()),
        })
    }

    async fn close(self) -> Result<()> {
        Ok(self.directory.close()?)
    }
}

#[tokio::test]
#[ignore = "requires the built TypeScript package, Node, Java and TLA2TOOLS_JAR"]
async fn payment_retries() -> Result<()> {
    fudokit::assert::<Payments<true>>(SPEC).await
}

#[tokio::test]
#[ignore = "requires the built TypeScript package, Node, Java and TLA2TOOLS_JAR"]
async fn reproduce_the_same_failure_and_verify_the_fix() -> Result<()> {
    let runner = Runner::new(SPEC);
    let report = runner.check::<Payments<false>>().await?;
    assert_eq!(report.verdict, Verdict::Mismatch);
    assert_eq!(report.queries.model, 1);
    assert_eq!(report.queries.generation, 5);
    assert_eq!(report.cases.len(), 4);
    assert_eq!(report.executions.len(), 2);
    assert_eq!(report.cases[1].index, Some(1));
    assert_eq!(report.cases[2].status, fudokit::Status::Unattempted);
    let failed = &report.executions[1];
    assert_eq!(failed.history.attempts[0].command["payload"], "42");
    let counts = |run: &fudokit::Execution| {
        run.history
            .attempts
            .iter()
            .map(|a| a.observed["commits"].as_u64().unwrap())
            .collect::<Vec<_>>()
    };
    assert_eq!(counts(failed), [1, 2]);
    let replay = runner.replay::<Payments<false>>(&failed.scenario).await?;
    assert_eq!(replay.queries.generation, 0);
    assert_eq!(replay.cases[0].index, Some(1));
    assert_eq!(replay.verdict, Verdict::Mismatch);
    let fixed = runner.replay::<Payments<true>>(&failed.scenario).await?;
    assert_eq!(fixed.queries.generation, 0);
    assert_eq!(counts(&fixed.executions[0]), [0, 1]);
    assert_eq!(fixed.executions[0].scenario, failed.scenario);
    let error = report.ensure_passed().unwrap_err();
    assert_eq!(
        error.to_string(),
        "Mismatch: Case 2: Pay mismatch at observation 1. Sequence: Pay [afterMutation] → Pay"
    );
    fixed.ensure_passed()
}
