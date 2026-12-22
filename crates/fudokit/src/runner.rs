use crate::{Driver, DriverError, Error, History, Result, execute, plan, wire};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    ffi::OsString,
    fmt,
    path::{Path, PathBuf},
    process::Stdio,
    time::Duration,
};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWrite, AsyncWriteExt, BufReader},
    process::{Child, Command},
    time::timeout,
};

const LAUNCH: &str = "import {run} from 'fudokit/testing/bridge'; await run(process.argv[1]);";
const FRAME_LIMIT: u64 = 16 * 1024 * 1024;

#[derive(Debug, Clone, Copy, Deserialize, PartialEq, Eq)]
pub enum Verdict {
    Passed,
    Mismatch,
    Incomplete,
    Inconclusive,
    ModelFailed,
    InvalidInput,
    Error,
    Cancelled,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Queries {
    pub model: u64,
    pub generation: u64,
    pub history: u64,
    pub localization: u64,
}

#[derive(Debug, Clone, Copy, Deserialize, PartialEq, Eq)]
pub enum Status {
    Matched,
    Mismatch,
    Unavailable,
    Inconclusive,
    Error,
    Cancelled,
    Unattempted,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Case {
    pub scenario_id: String,
    pub status: Status,
    pub index: Option<usize>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Report {
    format: String,
    pub verdict: Verdict,
    pub message: Option<String>,
    pub queries: Queries,
    pub cases: Vec<Case>,
    #[serde(skip)]
    pub executions: Vec<Execution>,
}

pub struct Execution {
    pub scenario: String,
    pub history: History,
}

// A panic in a test must not dump replay payloads or private application state.
impl fmt::Debug for Execution {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Execution")
            .field("scenario_id", &self.history.scenario_id)
            .finish_non_exhaustive()
    }
}

impl Report {
    pub fn ensure_passed(self) -> Result<()> {
        self.validate(&self.executions)?;
        if self.verdict == Verdict::Passed {
            Ok(())
        } else {
            Err(Box::new(self))
        }
    }
}

impl fmt::Display for Report {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{:?}", self.verdict)?;
        if let Some(message) = &self.message {
            write!(f, ": {message}")?;
        }
        Ok(())
    }
}
impl std::error::Error for Report {}

pub struct Runner {
    spec: PathBuf,
    node: OsString,
    wait: Duration,
}

impl Runner {
    pub fn new(spec: impl Into<PathBuf>) -> Self {
        Self {
            spec: spec.into(),
            node: "node".into(),
            wait: Duration::from_secs(120),
        }
    }

    pub fn node(mut self, executable: impl Into<OsString>) -> Self {
        self.node = executable.into();
        self
    }

    pub fn io_timeout(mut self, duration: Duration) -> Self {
        self.wait = duration;
        self
    }

    pub async fn check<D: Driver>(&self) -> Result<Report> {
        self.run::<D>(None).await
    }

    pub async fn replay<D: Driver>(&self, scenario: &str) -> Result<Report> {
        let saved = wire::parse(scenario.as_bytes())?;
        self.run::<D>(Some(&saved)).await
    }

    async fn run<D: Driver>(&self, replay: Option<&Value>) -> Result<Report> {
        let path = self.spec.canonicalize()?;
        let mut child = Command::new(&self.node)
            .current_dir(path.parent().ok_or("expected a spec file")?)
            .args(["--input-type=module", "--eval", LAUNCH, "--"])
            .arg(&path)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::inherit())
            .kill_on_drop(true)
            .spawn()?;
        let result = self.exchange::<D>(&mut child, replay).await;
        // exchange dropped stdin. Let Node abort TLC, await the JVM and remove its
        // working directory before falling back to a hard stop on an unresponsive bridge.
        if result.is_err()
            && !matches!(
                timeout(Duration::from_secs(3), child.wait()).await,
                Ok(Ok(_))
            )
        {
            let _ = child.kill().await;
        }
        result
    }

    async fn exchange<D: Driver>(
        &self,
        child: &mut Child,
        replay: Option<&Value>,
    ) -> Result<Report> {
        let mut input = child.stdin.take().ok_or("missing bridge stdin")?;
        let mut output = BufReader::new(child.stdout.take().ok_or("missing bridge stdout")?);
        timeout(self.wait, start(&mut input, replay)).await??;
        let mut executions = Vec::new();
        let mut frame = receive(&mut output, self.wait).await?;
        let mut batch = Vec::new();
        while frame["format"] == "scenario/1" {
            if let Some(saved) = replay
                && (!batch.is_empty() || saved != &frame)
            {
                return Err("bridge attempted a different replay".into());
            }
            let scenario = serde_json_canonicalizer::to_string(&frame)?;
            batch.push((scenario, frame));
            frame = receive(&mut output, self.wait).await?;
        }
        if !batch.is_empty() {
            if frame["format"] != "plan-end/1"
                || frame["count"].as_u64() != Some(batch.len() as u64)
            {
                return Err("incomplete scenario plan".into());
            }
            frame = receive(&mut output, self.wait).await?;
        }

        // Decode every selected command once before any setup, even when a later
        // scenario requires a capability this Rust implementation does not support.
        let mut plans = batch
            .iter()
            .enumerate()
            .map(|(case_index, (text, value))| {
                plan::<D>(text, value, None).map_err(|cause| {
                    Box::new(DriverError {
                        case_index,
                        scenario: text.clone(),
                        executions: Vec::new(),
                        history: None,
                        cause,
                    }) as Error
                })
            })
            .collect::<Result<Vec<_>>>()?
            .into_iter();
        while frame["format"] == "execute/1" {
            let case = plans.next().ok_or("unplanned scenario")?;
            if frame["scenarioId"] != case.scenario_id {
                return Err("bridge changed scenario after preflight".into());
            }
            let scenario = case.scenario.to_owned();
            let history = match execute::<D>(case).await {
                Ok(history) => history,
                Err(mut error) => {
                    error.case_index = executions.len();
                    error.executions = executions;
                    return Err(error);
                }
            };
            timeout(self.wait, send(&mut input, &history)).await??;
            executions.push(Execution { scenario, history });
            frame = receive(&mut output, self.wait).await?;
        }
        let mut report: Report = serde_json::from_value(frame)?;
        if report.verdict == Verdict::Passed && !plans.as_slice().is_empty() {
            return Err("bridge skipped planned scenarios".into());
        }
        drop(input);
        let mut trailing = [0];
        if timeout(self.wait, output.read(&mut trailing)).await?? != 0 {
            return Err("unexpected output after final report".into());
        }
        if !timeout(self.wait, child.wait()).await??.success() {
            return Err("bridge process failed".into());
        }
        report.validate(&executions)?;
        report.executions = executions;
        Ok(report)
    }
}

async fn receive(
    output: &mut BufReader<tokio::process::ChildStdout>,
    wait: Duration,
) -> Result<Value> {
    let mut line = Vec::new();
    let mut reader = output.take(FRAME_LIMIT);
    timeout(wait, reader.read_until(b'\n', &mut line)).await??;
    if line.last() != Some(&b'\n') {
        return Err(
            "truncated or oversized bridge output; check the spec and installed fudokit version"
                .into(),
        );
    }
    wire::parse(&line)
}

async fn start(input: &mut (impl AsyncWrite + Unpin), replay: Option<&Value>) -> Result<()> {
    // Keep the same frame budget as the generated scenario. Encoding it as a
    // JSON string inside the header would escape quotes and backslashes twice.
    send(input, &json!({"format":"run/1","replay":replay.is_some()})).await?;
    if let Some(scenario) = replay {
        send(input, scenario).await?;
    }
    Ok(())
}

async fn send(input: &mut (impl AsyncWrite + Unpin), frame: &impl serde::Serialize) -> Result<()> {
    let mut bytes = serde_json::to_vec(frame)?;
    bytes.push(b'\n');
    if bytes.len() as u64 > FRAME_LIMIT {
        return Err("bridge frame too large".into());
    }
    input.write_all(&bytes).await?;
    Ok(())
}

impl Report {
    fn validate(&self, executions: &[Execution]) -> Result<()> {
        if self.format != "report/1"
            || self.cases.len() < executions.len()
            || self
                .cases
                .iter()
                .zip(executions)
                .any(|(case, run)| case.scenario_id != run.history.scenario_id)
        {
            return Err("bridge report does not match executed scenarios".into());
        }
        if self.verdict == Verdict::Passed
            && (executions.is_empty()
                || self.cases.len() != executions.len()
                || self.queries.model == 0
                || self.queries.history != executions.len() as u64
                || self
                    .cases
                    .iter()
                    .any(|c| c.status != Status::Matched || c.index.is_some()))
        {
            return Err("incomplete passing report".into());
        }
        Ok(())
    }
}

pub async fn assert<D: Driver>(spec: impl AsRef<Path>) -> Result<()> {
    Runner::new(spec.as_ref())
        .check::<D>()
        .await?
        .ensure_passed()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn escaped_replay_uses_its_own_bounded_frame() {
        let scenario = json!({"format":"scenario/1","payload":"\"".repeat(4 * 1024 * 1024 + 1)});
        let mut bytes = Vec::new();
        start(&mut bytes, Some(&scenario)).await.unwrap();
        let mut frames = bytes.split_inclusive(|&byte| byte == b'\n');
        assert_eq!(wire::parse(frames.next().unwrap()).unwrap()["replay"], true);
        let frame = frames.next().unwrap();
        assert!(frame.len() as u64 <= FRAME_LIMIT);
        assert_eq!(wire::parse(frame).unwrap(), scenario);
        assert!(frames.next().is_none());
    }

    #[test]
    fn rejects_an_empty_or_unrelated_pass() {
        let mut report: Report = serde_json::from_value(json!({
            "format":"report/1", "verdict":"Passed", "message":null,
            "queries":{"model":1,"generation":1,"history":0,"localization":0},
            "cases":[]
        }))
        .unwrap();
        assert!(report.validate(&[]).is_err());
        report.cases.push(Case {
            scenario_id: "a".repeat(64),
            status: Status::Matched,
            index: None,
        });
        let run = Execution {
            scenario: String::new(),
            history: History {
                format: "history/1",
                identity: crate::Identity {
                    instance_id: "0".repeat(64),
                    projection_id: "1".repeat(64),
                    revision: "1".into(),
                },
                initial: json!({}),
                attempts: Vec::new(),
                scenario_id: "b".repeat(64),
            },
        };
        report.queries.history = 1;
        assert!(report.validate(&[run]).is_err());
    }
}
