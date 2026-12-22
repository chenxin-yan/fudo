#![doc = include_str!("../README.md")]

mod runner;
mod wire;

pub use runner::{BridgeError, Case, Execution, Queries, Report, Runner, Status, Verdict, assert};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fmt;

pub type Error = Box<dyn std::error::Error + Send + Sync>;
pub type Result<T> = std::result::Result<T, Error>;

#[derive(Clone, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Identity {
    pub instance_id: String,
    pub projection_id: String,
    pub revision: String,
}

impl Identity {
    pub fn from_scenario(bytes: &[u8]) -> Result<Self> {
        identity(&wire::parse(bytes)?)
    }
}

fn identity(scenario: &Value) -> Result<Identity> {
    let fields = wire::object(
        scenario,
        &["format", "instanceId", "projectionId", "revision", "steps"],
    )?;
    if fields["format"] != "scenario/1" {
        return Err("unsupported scenario format".into());
    }
    let id = Identity::deserialize(scenario)?;
    for hash in [&id.instance_id, &id.projection_id] {
        if hash.len() != 64
            || !hash
                .bytes()
                .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
        {
            return Err("invalid compatibility ID".into());
        }
    }
    if id.revision.trim().is_empty() {
        return Err("missing mapping revision".into());
    }
    Ok(id)
}

pub struct Request<'a> {
    pub name: &'a str,
    pub payload: Option<&'a Value>,
    pub attempt: usize,
    pub control: Option<&'a str>,
}

pub struct Context<'a> {
    attempt: usize,
    control: Option<&'a str>,
    calls: usize,
}

impl Context<'_> {
    pub fn attempt(&self) -> usize {
        self.attempt
    }
    pub fn control(&self) -> Option<&str> {
        self.control
    }

    /// Call exactly once when the requested control takes effect, never otherwise.
    pub fn fired(&mut self) {
        self.calls += 1;
    }
}

/// Maps a specification's commands, controls and observations to an implementation.
///
/// The runner calls [`Driver::decode`] for all selected steps before opening any
/// sessions. Each case gets a fresh [`Driver::setup`], an initial observation and
/// one observation after each successful command. [`Driver::close`] runs even if
/// a command or observation returns an error. Sessions run sequentially on the
/// caller's executor and need not be `Send`.
pub trait Driver: Sized {
    const REVISION: &'static str;
    type Command;
    type Outcome: Serialize;
    type Observation: Serialize;

    fn decode(request: Request<'_>) -> Result<Self::Command>;
    fn setup() -> impl Future<Output = Result<Self>>;
    fn execute(
        &mut self,
        command: Self::Command,
        context: &mut Context<'_>,
    ) -> impl Future<Output = Result<Self::Outcome>>;
    fn observe(&mut self) -> impl Future<Output = Result<Self::Observation>>;
    fn close(self) -> impl Future<Output = Result<()>> {
        std::future::ready(Ok(()))
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct History {
    format: &'static str,
    #[serde(flatten)]
    identity: Identity,
    pub scenario_id: String,
    pub initial: Value,
    pub attempts: Vec<Attempt>,
}

#[derive(Serialize)]
pub struct Attempt {
    pub attempt: usize,
    pub command: Value,
    pub outcome: String,
    pub fired: Option<String>,
    pub observed: Value,
}

impl History {
    pub fn to_json(&self) -> Result<String> {
        Ok(serde_json::to_string(self)?)
    }
}

struct Step<'a, C> {
    wire: &'a Value,
    command: C,
    context: Context<'a>,
}

fn prepare<'a, D: Driver>(scenario: &'a Value) -> Result<Vec<Step<'a, D::Command>>> {
    let steps = scenario["steps"]
        .as_array()
        .filter(|s| !s.is_empty())
        .ok_or("expected nonempty steps")?;
    steps
        .iter()
        .enumerate()
        .map(|(index, step)| {
            let fields = wire::object(step, &["command", "control"])?;
            let attempt = index + 1;
            let control = match &fields["control"] {
                Value::Null => None,
                Value::String(name) if !name.trim().is_empty() => Some(name.as_str()),
                _ => return Err(format!("invalid control at attempt {attempt}").into()),
            };
            let raw = &fields["command"];
            let payload = raw.get("payload");
            wire::object(
                raw,
                if payload.is_some() {
                    &["name", "payload"]
                } else {
                    &["name"]
                },
            )?;
            let name = raw["name"]
                .as_str()
                .filter(|s| !s.is_empty())
                .ok_or("missing command name")?;
            let command = D::decode(Request {
                name,
                payload,
                attempt,
                control,
            })?;
            Ok(Step {
                wire: raw,
                command,
                context: Context {
                    attempt,
                    control,
                    calls: 0,
                },
            })
        })
        .collect()
}

async fn observe<D: Driver>(driver: &mut D) -> Result<Value> {
    let value = wire::parse(&serde_json::to_vec(&driver.observe().await?)?)?;
    let fields = value.as_object().ok_or("expected an observation object")?;
    if !fields
        .values()
        .all(|v| v.is_string() || v.is_boolean() || v.is_number())
    {
        return Err("expected scalar observations".into());
    }
    Ok(value)
}

async fn drive<D: Driver>(
    driver: &mut D,
    steps: Vec<Step<'_, D::Command>>,
    identity: Identity,
    scenario_id: String,
) -> Result<History> {
    let initial = observe(driver).await?;
    let mut attempts = Vec::with_capacity(steps.len());
    for Step {
        wire,
        command,
        mut context,
    } in steps
    {
        let outcome = driver.execute(command, &mut context).await?;
        if context.calls != usize::from(context.control.is_some()) {
            return Err(format!("control firing mismatch at attempt {}", context.attempt).into());
        }
        let outcome = wire::parse(&serde_json::to_vec(&outcome)?)?;
        let outcome = outcome
            .as_str()
            .filter(|s| !s.is_empty())
            .ok_or("expected an outcome name")?
            .to_owned();
        attempts.push(Attempt {
            attempt: context.attempt,
            command: wire.clone(),
            fired: context.control.map(str::to_owned),
            outcome,
            observed: observe(driver).await?,
        });
    }
    Ok(History {
        format: "history/1",
        identity,
        scenario_id,
        initial,
        attempts,
    })
}

#[derive(Debug)]
pub struct CleanupError {
    pub failure: Error,
    pub cleanup: Error,
}

impl fmt::Display for CleanupError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}; cleanup also failed: {}", self.failure, self.cleanup)
    }
}
impl std::error::Error for CleanupError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        Some(self.failure.as_ref())
    }
}

/// A driver failure with replay inputs and any completed executions.
///
/// When only cleanup fails, [`Self::history`] retains the completed history.
/// Test diagnostics show the cause's display text, so keep it free of sensitive data.
pub struct DriverError {
    pub case_index: usize,
    pub scenario: String,
    pub executions: Vec<Execution>,
    pub history: Option<History>,
    pub cause: Error,
}

impl fmt::Display for DriverError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(
            f,
            "Driver failed in case {}: {}",
            self.case_index + 1,
            self.cause
        )
    }
}

impl fmt::Debug for DriverError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("DriverError")
            .field("case", &(self.case_index + 1))
            .field("cause", &self.cause.to_string())
            .field("has_history", &self.history.is_some())
            .finish_non_exhaustive()
    }
}

impl std::error::Error for DriverError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        Some(self.cause.as_ref())
    }
}

#[test]
fn driver_debug_shows_the_cause_without_replay_data() {
    let error = DriverError {
        case_index: 0,
        scenario: "private request".into(),
        executions: Vec::new(),
        history: Some(History {
            format: "history/1",
            identity: Identity {
                instance_id: "0".repeat(64),
                projection_id: "1".repeat(64),
                revision: "1".into(),
            },
            scenario_id: "2".repeat(64),
            initial: serde_json::json!({"receipt": "private observation"}),
            attempts: Vec::new(),
        }),
        cause: std::io::Error::from(std::io::ErrorKind::ConnectionRefused).into(),
    };
    let output = format!("{error:?}");
    assert!(output.contains(&error.cause.to_string()));
    assert!(!output.contains("private"));
}

struct Plan<'a, C> {
    scenario: &'a str,
    scenario_id: String,
    id: Identity,
    steps: Vec<Step<'a, C>>,
}

fn plan<'a, D: Driver>(
    scenario: &'a str,
    value: &'a Value,
    expected: Option<&Identity>,
) -> Result<Plan<'a, D::Command>> {
    let id = identity(value)?;
    if expected.is_some_and(|expected| expected != &id) || id.revision != D::REVISION {
        return Err("incompatible scenario identity or driver revision".into());
    }
    Ok(Plan {
        scenario,
        scenario_id: wire::digest(value)?,
        id,
        steps: prepare::<D>(value)?,
    })
}

/// Executes a scenario against an expected identity without Node or a checker.
///
/// A successful result is a recorded [`History`], **not** a verdict. To check
/// a saved scenario against the model, use [`Runner::replay`] and then
/// [`Report::ensure_passed`].
pub async fn run<D: Driver>(bytes: &[u8], expected: &Identity) -> Result<History> {
    let value = wire::parse(bytes)?;
    let case = plan::<D>(std::str::from_utf8(bytes)?, &value, Some(expected))?;
    execute::<D>(case).await.map_err(|error| error as Error)
}

async fn execute<D: Driver>(
    case: Plan<'_, D::Command>,
) -> std::result::Result<History, Box<DriverError>> {
    let failed = |cause, history| {
        Box::new(DriverError {
            case_index: 0,
            scenario: case.scenario.to_owned(),
            executions: Vec::new(),
            history,
            cause,
        })
    };
    let mut driver = D::setup().await.map_err(|cause| failed(cause, None))?;
    let result = drive(&mut driver, case.steps, case.id, case.scenario_id).await;
    match (result, driver.close().await) {
        (Ok(history), Ok(())) => Ok(history),
        (Err(cause), Ok(())) => Err(failed(cause, None)),
        (Ok(history), Err(cause)) => Err(failed(cause, Some(history))),
        (Err(failure), Err(cleanup)) => {
            Err(failed(Box::new(CleanupError { failure, cleanup }), None))
        }
    }
}
