use crate::{Driver, History, Result, execute, wire};
use serde::Deserialize;
use serde_json::json;
use std::{
    ffi::OsString,
    fmt,
    path::{Path, PathBuf},
    process::Stdio,
    time::Duration,
};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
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
        self.run::<D>(Some(scenario)).await
    }

    async fn run<D: Driver>(&self, replay: Option<&str>) -> Result<Report> {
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
        if result.is_err() {
            let _ = child.kill().await;
        }
        result
    }

    async fn exchange<D: Driver>(&self, child: &mut Child, replay: Option<&str>) -> Result<Report> {
        let mut input = child.stdin.take().ok_or("missing bridge stdin")?;
        let mut output = BufReader::new(child.stdout.take().ok_or("missing bridge stdout")?);
        let request = json!({"format":"run/1","cases":replay.map(|s| [s])});
        timeout(self.wait, send(&mut input, &request)).await??;
        let mut executions = Vec::new();
        let mut report: Report = loop {
            let mut line = Vec::new();
            let mut reader = (&mut output).take(FRAME_LIMIT);
            timeout(self.wait, reader.read_until(b'\n', &mut line)).await??;
            if line.last() != Some(&b'\n') {
                return Err("truncated or oversized bridge output; check the spec and installed fudokit version".into());
            }
            let frame = wire::parse(&line)?;
            match frame["format"].as_str() {
                Some("scenario/1") => {
                    // The core has already checked model and mapping identities and authorized
                    // these inputs. The Rust driver independently checks revision and commands.
                    if let Some(saved) = replay
                        && (!executions.is_empty() || wire::parse(saved.as_bytes())? != frame)
                    {
                        return Err("bridge attempted a different replay".into());
                    }
                    let history = execute::<D>(&frame, None).await?;
                    timeout(self.wait, send(&mut input, &history)).await??;
                    line.pop();
                    executions.push(Execution {
                        scenario: String::from_utf8(line)?,
                        history,
                    });
                }
                Some("report/1") => break serde_json::from_value(frame)?,
                _ => return Err("unexpected bridge frame".into()),
            }
        };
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

async fn send(input: &mut tokio::process::ChildStdin, frame: &impl serde::Serialize) -> Result<()> {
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
