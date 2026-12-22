use super::{Adapter, HISTORY, SCENARIO};
use fudokit::{BridgeError, Result, Runner};
use serde_json::{Value, json};
use std::{fs, io::ErrorKind, time::Duration};
use tokio::time::{sleep, timeout};

fn bridge(dir: &tempfile::TempDir, body: &str) -> Result<Runner> {
    // Keep the executable immutable. Concurrent forks can inherit another test's open
    // write handle, making a freshly written executable fail with ETXTBSY.
    let path = dir.path().join("spec");
    fs::write(&path, format!("set -eu\nread -r header\n{body}\n"))?;
    Ok(Runner::new(path).node(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/tests/support/bridge.sh"
    )))
}

#[tokio::test]
async fn dropping_check_waits_for_bridge_cleanup_on_eof() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let runner = bridge(
        &dir,
        ": >ready\nif read -r line; then exit 1; fi\n: >cleaned",
    )?;
    let ready = dir.path().join("ready");
    tokio::select! {
        result = runner.check::<Adapter<0>>() => panic!("unexpected result: {result:?}"),
        result = timeout(Duration::from_secs(5), async {
            while !ready.exists() {
                sleep(Duration::from_millis(10)).await;
            }
        }) => result?,
    }
    assert!(dir.path().join("cleaned").exists());
    Ok(())
}

#[tokio::test]
async fn bridge_failures_keep_the_history_even_if_sending_it_failed() -> Result<()> {
    let scenario: Value = serde_json::from_slice(SCENARIO)?;
    let history: Value = serde_json::from_slice(HISTORY)?;
    let execute = json!({"format":"execute/1","scenarioId":history["scenarioId"]});
    let end = json!({"format":"plan-end/1","count":1});
    for (body, kind) in [
        (
            format!("exec 0<&-\necho '{execute}'"),
            ErrorKind::BrokenPipe,
        ),
        (
            format!("echo '{execute}'\nread -r history\nread -r more"),
            ErrorKind::TimedOut,
        ),
    ] {
        let dir = tempfile::tempdir()?;
        let runner = bridge(&dir, &format!("echo '{scenario}'\necho '{end}'\n{body}"))?;
        let error = runner
            .io_timeout(Duration::from_secs(1))
            .check::<Adapter<0>>()
            .await
            .unwrap_err();
        let failure = error.downcast_ref::<BridgeError>().unwrap();
        assert_eq!(
            failure
                .cause
                .downcast_ref::<std::io::Error>()
                .unwrap()
                .kind(),
            kind
        );
        if kind == ErrorKind::TimedOut {
            assert!(error.to_string().contains("io_timeout"));
        }
        assert_eq!(failure.executions.len(), 1);
        let run = &failure.executions[0];
        assert_eq!(serde_json::from_str::<Value>(&run.scenario)?, scenario);
        assert_eq!(serde_json::to_value(&run.history)?, history);
        assert!(!format!("{failure:?}").contains("dropReply"));
    }
    Ok(())
}
