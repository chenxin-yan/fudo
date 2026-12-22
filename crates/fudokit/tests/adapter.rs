use fudokit::{Context, Driver, DriverError, Identity, Request, Result, run};
use serde_json::{Value, json};
use std::cell::Cell;

#[cfg(unix)]
#[path = "support/bridge.rs"]
mod bridge;

const SCENARIO: &[u8] =
    include_bytes!("../../../packages/fudokit/test/fixtures/payment/scenario.json");
const HISTORY: &[u8] =
    include_bytes!("../../../packages/fudokit/test/fixtures/payment/history.json");

thread_local! {
    static OPENED: Cell<usize> = const { Cell::new(0) };
    static CLOSED: Cell<usize> = const { Cell::new(0) };
}

struct Adapter<const FAULT: u8> {
    paid: bool,
    acknowledged: bool,
}

impl<const FAULT: u8> Driver for Adapter<FAULT> {
    const REVISION: &'static str = "payment-42/1";
    type Command = u64;
    type Outcome = &'static str;
    type Observation = Value;

    fn decode(request: Request<'_>) -> Result<u64> {
        if FAULT == 4 && request.control == Some("afterMutation") {
            return Ok(42);
        }
        if request.name != "Pay"
            || request.payload.and_then(Value::as_str) != Some("42")
            || !matches!(
                (request.control, request.attempt),
                (None, _) | (Some("dropReply"), 1)
            )
        {
            return Err("unexpected request".into());
        }
        Ok(42)
    }
    async fn setup() -> Result<Self> {
        OPENED.set(OPENED.get() + 1);
        Ok(Self {
            paid: false,
            acknowledged: false,
        })
    }
    async fn execute(&mut self, id: u64, context: &mut Context<'_>) -> Result<Self::Outcome> {
        assert_eq!(id, 42);
        if FAULT == 4 && context.control() == Some("afterMutation") {
            return Err("application error".into());
        }
        self.paid = true;
        if context.control().is_some() {
            if FAULT != 1 {
                context.fired();
            }
            if FAULT == 2 {
                context.fired();
            }
            if FAULT == 3 {
                return Err("application error".into());
            }
            Ok("LostReply")
        } else {
            self.acknowledged = true;
            Ok("Respond")
        }
    }
    async fn observe(&mut self) -> Result<Value> {
        if FAULT == 6 {
            return Ok(json!({"receipt":"none","reply":"none"}));
        }
        Ok(json!({ "commits":u8::from(self.paid),
            "receipt": if self.paid {"r1"} else {"none"},
            "reply": if self.acknowledged {"r1"} else {"none"}
        }))
    }
    async fn close(self) -> Result<()> {
        CLOSED.set(CLOSED.get() + 1);
        if matches!(FAULT, 3 | 5) {
            return Err("cleanup error".into());
        }
        Ok(())
    }
}

#[tokio::test]
async fn matches_the_independent_v1_fixture_byte_for_byte_after_json_decoding() -> Result<()> {
    let expected = Identity::from_scenario(SCENARIO)?;
    let actual = run::<Adapter<0>>(SCENARIO, &expected).await?;
    assert_eq!(
        serde_json::to_value(actual)?,
        serde_json::from_slice::<Value>(HISTORY)?
    );
    assert_eq!(CLOSED.get(), 1);
    Ok(())
}

#[tokio::test]
#[ignore = "requires the built TypeScript package, Node, Java and TLA2TOOLS_JAR"]
async fn saved_cases_round_trip_through_the_bridge() -> Result<()> {
    let runner = fudokit::Runner::new("../../packages/fudokit/test/consumer/payment.external.ts");
    let text = std::str::from_utf8(SCENARIO)?;
    let report = runner.replay::<Adapter<0>>(text).await?;
    assert_eq!(report.queries.generation, 0);
    assert_eq!(report.queries.model, 1);
    assert_eq!(report.queries.history, 1);
    assert_eq!(report.executions.len(), 1);
    assert_eq!(report.cases[0].status, fudokit::Status::Matched);
    report.ensure_passed()?;
    let stale = runner
        .replay::<Adapter<0>>(&text.replace("payment-42/1", "bad"))
        .await?;
    assert_eq!(stale.verdict, fudokit::Verdict::InvalidInput);
    assert!(stale.executions.is_empty());
    assert!(stale.to_string().contains("input.revision"));
    assert_eq!(OPENED.get(), 1);
    let invalid = runner.replay::<Adapter<6>>(text).await?;
    assert_eq!(invalid.verdict, fudokit::Verdict::InvalidInput);
    assert!(
        invalid.to_string().contains("input.initial.commits"),
        "{invalid}"
    );
    Ok(())
}

#[tokio::test]
#[ignore = "requires the built TypeScript package, Node, Java and TLA2TOOLS_JAR"]
async fn preflights_the_whole_suite_and_keeps_replay_evidence_on_driver_failure() -> Result<()> {
    let runner = fudokit::Runner::new("../../packages/fudokit/test/consumer/payment.external.ts");
    let preflight = runner.check::<Adapter<0>>().await.unwrap_err();
    let rejected = preflight.downcast_ref::<DriverError>().unwrap();
    assert_eq!(rejected.case_index, 1);
    assert_eq!(OPENED.get(), 0);
    let error = runner.check::<Adapter<4>>().await.unwrap_err();
    let failure = error.downcast_ref::<DriverError>().unwrap();
    assert_eq!(failure.case_index, 1);
    assert_eq!(failure.executions.len(), 1);
    assert_eq!(failure.executions[0].history.attempts[0].outcome, "Respond");
    assert_eq!(failure.cause.to_string(), "application error");
    assert!(!format!("{failure:?}").contains("afterMutation"));
    assert_eq!(failure.scenario, rejected.scenario);
    assert_eq!(OPENED.get(), 2);
    assert_eq!(CLOSED.get(), 2);
    let replay = runner
        .replay::<Adapter<4>>(&failure.scenario)
        .await
        .unwrap_err();
    let repeat = replay.downcast_ref::<DriverError>().unwrap();
    assert_eq!(repeat.case_index, 0);
    assert!(repeat.executions.is_empty());
    assert_eq!(repeat.scenario, failure.scenario);
    assert_eq!(OPENED.get(), 3);
    Ok(())
}

#[tokio::test]
async fn rejects_incompatible_or_unauthorized_steps_before_session_setup() -> Result<()> {
    let expected = Identity::from_scenario(SCENARIO)?;
    let saved = std::str::from_utf8(SCENARIO)?;
    for text in [
        saved.replace("scenario/1", "scenario/2"),
        saved.replace("payment-42/1", "bad"),
        saved.replace(&expected.projection_id, &"b".repeat(64)),
        saved.replace(&expected.instance_id, &"a".repeat(64)),
        saved.replace("\"control\": null", "\"control\":\"dropReply\""),
        saved.replace("\"payload\": \"42\"", "\"payload\":42"),
        saved.replace(
            "\"payload\": \"42\"",
            "\"payload\":\"42\",\"payload\":\"42\"",
        ),
        saved.replace("\"control\": null", "\"invalid\":null"),
    ] {
        assert!(run::<Adapter<0>>(text.as_bytes(), &expected).await.is_err());
    }
    assert_eq!(OPENED.get(), 0);
    Ok(())
}

#[tokio::test]
async fn closes_after_every_failure_and_preserves_both_errors() -> Result<()> {
    let expected = Identity::from_scenario(SCENARIO)?;
    assert!(run::<Adapter<1>>(SCENARIO, &expected).await.is_err());
    assert!(run::<Adapter<2>>(SCENARIO, &expected).await.is_err());
    let error = run::<Adapter<3>>(SCENARIO, &expected).await.err().unwrap();
    let failure = error.downcast_ref::<DriverError>().unwrap();
    let combined = failure
        .cause
        .downcast_ref::<fudokit::CleanupError>()
        .unwrap();
    assert_eq!(combined.failure.to_string(), "application error");
    assert_eq!(combined.cleanup.to_string(), "cleanup error");
    let error = run::<Adapter<5>>(SCENARIO, &expected).await.err().unwrap();
    let failure = error.downcast_ref::<DriverError>().unwrap();
    assert_eq!(failure.history.as_ref().unwrap().attempts.len(), 2);
    assert_eq!(failure.cause.to_string(), "cleanup error");
    assert_eq!(CLOSED.get(), 4);
    Ok(())
}
