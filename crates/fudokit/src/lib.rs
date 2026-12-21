mod runner;
mod wire;

pub use runner::{Case, Execution, Queries, Report, Runner, Status, Verdict, assert};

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

    pub fn fired(&mut self) {
        self.calls += 1;
    }
}

// Drivers run sequentially on the caller's executor; applications need not be Send.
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

pub async fn run<D: Driver>(bytes: &[u8], expected: &Identity) -> Result<History> {
    let scenario = wire::parse(bytes)?;
    execute::<D>(&scenario, Some(expected)).await
}

async fn execute<D: Driver>(scenario: &Value, expected: Option<&Identity>) -> Result<History> {
    let id = identity(scenario)?;
    if expected.is_some_and(|expected| expected != &id) || id.revision != D::REVISION {
        return Err("incompatible scenario identity or driver revision".into());
    }
    let scenario_id = wire::digest(scenario)?;
    let steps = prepare::<D>(scenario)?;
    let mut driver = D::setup().await?;
    let result = drive(&mut driver, steps, id, scenario_id).await;
    match (result, driver.close().await) {
        (Ok(history), Ok(())) => Ok(history),
        (Err(error), Ok(())) | (Ok(_), Err(error)) => Err(error),
        (Err(failure), Err(cleanup)) => Err(Box::new(CleanupError { failure, cleanup })),
    }
}
