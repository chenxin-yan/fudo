use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{error::Error, fmt::Write, io};

const SAVED: &str = include_str!("../../scenario.json");

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Scenario {
    format: String,
    instance_id: String,
    projection_id: String,
    revision: String,
    steps: Vec<Step>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Step {
    command: Command,
    control: Option<Control>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Command {
    name: String,
    payload: String,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
enum Control {
    AfterMutation,
    DropReply,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct History {
    format: &'static str,
    instance_id: String,
    projection_id: String,
    revision: String,
    scenario_id: String,
    initial: Observation,
    attempts: Vec<Attempt>,
}

#[derive(Serialize)]
struct Attempt {
    attempt: usize,
    command: Command,
    outcome: Outcome,
    fired: Option<Control>,
    observed: Observation,
}

#[derive(Serialize)]
enum Outcome {
    Interrupted,
    LostReply,
    Respond,
}

#[derive(Clone, Copy, Serialize)]
struct Observation {
    commits: u32,
    receipt: &'static str,
    reply: &'static str,
}

fn prepare(input: &str) -> Result<(Scenario, String), Box<dyn Error>> {
    // Decode structs first: parsing into Value alone would discard duplicate keys.
    let case: Scenario = serde_json::from_str(input)?;
    let wire: serde_json::Value = serde_json::from_str(input)?;
    // Serde also accepts positional arrays for structs and absent Option fields.
    if serde_json::to_value(&case)? != wire {
        return Err("expected named fields and an explicit control".into());
    }
    let saved: Scenario = serde_json::from_str(SAVED)?;
    if case.format != "scenario/1"
        || case.instance_id != saved.instance_id
        || case.projection_id != saved.projection_id
        || case.revision != saved.revision
    {
        return Err("incompatible payment case".into());
    }
    if !(1..=2).contains(&case.steps.len()) {
        return Err("expected one or two attempts".into());
    }
    for (index, step) in case.steps.iter().enumerate() {
        if step.command.name != "Pay" || step.command.payload != "42" {
            return Err("unsupported request".into());
        }
        if index != 0 && step.control.is_some() {
            return Err("only the first attempt can be controlled".into());
        }
    }

    // Only ASCII keys, fixed ASCII strings and null are admitted here. Value's
    // sorted maps and compact serialization suffice for this canonical subset.
    let mut scenario_id = String::new();
    for byte in Sha256::digest(serde_json::to_vec(&wire)?) {
        write!(scenario_id, "{byte:02x}")?;
    }
    Ok((case, scenario_id))
}

fn run(input: &str) -> Result<History, Box<dyn Error>> {
    let (case, scenario_id) = prepare(input)?;
    let initial = Observation {
        commits: 0,
        receipt: "none",
        reply: "none",
    };
    let mut state = initial;
    let mut attempts = Vec::new();
    for (index, step) in case.steps.into_iter().enumerate() {
        // One request ID: a retry reuses the durable receipt, if any.
        let mut transaction = state;
        if transaction.receipt == "none" {
            transaction.commits += 1;
            transaction.receipt = "r1";
        }
        let outcome = match step.control {
            Some(Control::AfterMutation) => Outcome::Interrupted, // discard transaction
            Some(Control::DropReply) => {
                state = transaction;
                Outcome::LostReply
            }
            None => {
                state = transaction;
                state.reply = state.receipt;
                Outcome::Respond
            }
        };
        attempts.push(Attempt {
            attempt: index + 1,
            command: step.command,
            outcome,
            fired: step.control,
            observed: state,
        });
    }
    Ok(History {
        format: "history/1",
        instance_id: case.instance_id,
        projection_id: case.projection_id,
        revision: case.revision,
        scenario_id,
        initial,
        attempts,
    })
}

fn main() -> Result<(), Box<dyn Error>> {
    let input = io::read_to_string(io::stdin().lock())?;
    serde_json::to_writer(io::stdout().lock(), &run(&input)?)?;
    Ok(())
}

#[test]
fn produces_the_shared_history() {
    let expected: serde_json::Value =
        serde_json::from_str(include_str!("../../history.json")).unwrap();
    assert_eq!(serde_json::to_value(run(SAVED).unwrap()).unwrap(), expected);
}

#[test]
fn interrupts_before_commit_then_retries() {
    let input = SAVED.replace("dropReply", "afterMutation");
    let history = run(&input).unwrap();
    let interrupted = &history.attempts[0];
    assert!(matches!(interrupted.outcome, Outcome::Interrupted));
    assert!(matches!(interrupted.fired, Some(Control::AfterMutation)));
    assert_eq!(interrupted.observed.commits, 0);
    assert_eq!(interrupted.observed.receipt, "none");
    assert_eq!(interrupted.observed.reply, "none");
    assert_eq!(history.attempts[1].observed.commits, 1);
}

#[test]
fn rejects_alternate_serde_representations() {
    let mut input: serde_json::Value = serde_json::from_str(SAVED).unwrap();
    for step in [
        serde_json::json!({"command": ["Pay", "42"], "control": null}),
        serde_json::json!({"command": {"name": "Pay", "payload": "42"}}),
        serde_json::json!({"command": {"name": "Pay", "payload": "42"}, "control": {"dropReply": null}}),
    ] {
        input["steps"][0] = step;
        assert!(run(&input.to_string()).is_err());
    }
}
