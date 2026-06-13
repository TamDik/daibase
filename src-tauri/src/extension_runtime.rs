use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::path::{Component, Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::Mutex;
use std::thread;
use tauri::{AppHandle, Emitter, Manager};
use uuid::Uuid;

const OUTPUT_EVENT: &str = "extension-runtime:output";
const EXIT_EVENT: &str = "extension-runtime:exit";

#[derive(Default)]
pub struct ExtensionRuntimes {
    sessions: Mutex<HashMap<String, RuntimeProcess>>,
}

struct RuntimeProcess {
    child: Child,
    stdin: ChildStdin,
}

#[derive(Debug, Serialize)]
pub struct ExtensionRuntimeSummary {
    pub id: String,
    pub entry: String,
}

#[derive(Debug, Clone, Serialize)]
struct RuntimeOutputEvent {
    runtime_id: String,
    stream: String,
    payload: Value,
}

#[derive(Debug, Clone, Serialize)]
struct RuntimeExitEvent {
    runtime_id: String,
    code: Option<i32>,
}

pub fn start(
    app: AppHandle,
    runtimes: &ExtensionRuntimes,
    entry: String,
) -> Result<ExtensionRuntimeSummary, String> {
    let entry_path = resolve_entry(&app, &entry)?;
    start_path(app, runtimes, entry_path, entry)
}

pub fn start_path(
    app: AppHandle,
    runtimes: &ExtensionRuntimes,
    entry_path: PathBuf,
    entry: String,
) -> Result<ExtensionRuntimeSummary, String> {
    let mut child = Command::new(python_command())
        .arg(&entry_path)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| format!("Python ランタイムを起動できません: {error}"))?;
    let stdin = child
        .stdin
        .take()
        .ok_or_else(|| "Python ランタイムの標準入力を開けません。".to_string())?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "Python ランタイムの標準出力を開けません。".to_string())?;
    let stderr = child
        .stderr
        .take()
        .ok_or_else(|| "Python ランタイムの標準エラーを開けません。".to_string())?;
    let runtime_id = Uuid::new_v4().to_string();

    spawn_stdout_reader(app.clone(), runtime_id.clone(), stdout);
    spawn_stderr_reader(app.clone(), runtime_id.clone(), stderr);

    runtimes
        .sessions
        .lock()
        .map_err(to_error)?
        .insert(runtime_id.clone(), RuntimeProcess { child, stdin });

    Ok(ExtensionRuntimeSummary {
        id: runtime_id,
        entry,
    })
}

pub fn send(
    runtimes: &ExtensionRuntimes,
    runtime_id: String,
    message: Value,
) -> Result<(), String> {
    let mut sessions = runtimes.sessions.lock().map_err(to_error)?;
    let runtime = sessions
        .get_mut(&runtime_id)
        .ok_or_else(|| "拡張ランタイムが見つかりません。".to_string())?;
    serde_json::to_writer(&mut runtime.stdin, &message).map_err(to_error)?;
    runtime.stdin.write_all(b"\n").map_err(to_error)?;
    runtime.stdin.flush().map_err(to_error)
}

pub fn stop(runtimes: &ExtensionRuntimes, runtime_id: String) -> Result<(), String> {
    let Some(mut runtime) = runtimes
        .sessions
        .lock()
        .map_err(to_error)?
        .remove(&runtime_id)
    else {
        return Ok(());
    };
    if runtime.child.try_wait().map_err(to_error)?.is_none() {
        runtime.child.kill().map_err(to_error)?;
        runtime.child.wait().map_err(to_error)?;
    }
    Ok(())
}

fn resolve_entry(app: &AppHandle, entry: &str) -> Result<PathBuf, String> {
    validate_entry(entry)?;
    let development_root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../plugins");
    let root = if development_root.is_dir() {
        development_root
    } else {
        app.path().resource_dir().map_err(to_error)?.join("plugins")
    };
    let root = fs_canonicalize(&root)?;
    let path = fs_canonicalize(&root.join(entry))?;
    if !path.starts_with(&root) || !path.is_file() {
        return Err(format!("拡張ランタイムの entry が見つかりません: {entry}"));
    }
    Ok(path)
}

fn validate_entry(entry: &str) -> Result<(), String> {
    let path = Path::new(entry);
    if path.is_absolute()
        || entry.contains('\\')
        || path
            .components()
            .any(|component| matches!(component, Component::ParentDir))
        || path.extension().and_then(|value| value.to_str()) != Some("py")
    {
        return Err(
            "拡張ランタイムの entry は plugins 配下の相対 Python パスにしてください。".to_string(),
        );
    }
    Ok(())
}

fn spawn_stdout_reader(
    app: AppHandle,
    runtime_id: String,
    stdout: impl std::io::Read + Send + 'static,
) {
    thread::spawn(move || {
        for line in BufReader::new(stdout).lines() {
            match line {
                Ok(line) => {
                    let payload = serde_json::from_str(&line)
                        .unwrap_or_else(|_| serde_json::json!({ "type": "log", "text": line }));
                    emit_output(&app, &runtime_id, "stdout", payload);
                }
                Err(error) => {
                    emit_output(
                        &app,
                        &runtime_id,
                        "stderr",
                        serde_json::json!({ "type": "error", "message": error.to_string() }),
                    );
                    break;
                }
            }
        }
        let _ = app.emit(
            EXIT_EVENT,
            RuntimeExitEvent {
                runtime_id,
                code: None,
            },
        );
    });
}

fn spawn_stderr_reader(
    app: AppHandle,
    runtime_id: String,
    stderr: impl std::io::Read + Send + 'static,
) {
    thread::spawn(move || {
        for line in BufReader::new(stderr).lines().map_while(Result::ok) {
            emit_output(
                &app,
                &runtime_id,
                "stderr",
                serde_json::json!({ "type": "log", "text": line }),
            );
        }
    });
}

fn emit_output(app: &AppHandle, runtime_id: &str, stream: &str, payload: Value) {
    let _ = app.emit(
        OUTPUT_EVENT,
        RuntimeOutputEvent {
            runtime_id: runtime_id.to_string(),
            stream: stream.to_string(),
            payload,
        },
    );
}

fn python_command() -> String {
    std::env::var("DAIBASE_PYTHON").unwrap_or_else(|_| "python3".to_string())
}

fn fs_canonicalize(path: &Path) -> Result<PathBuf, String> {
    std::fs::canonicalize(path)
        .map_err(|_| format!("拡張ランタイムのパスを解決できません: {}", path.display()))
}

fn to_error(error: impl ToString) -> String {
    error.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_relative_python_entry() {
        assert!(validate_entry("ai-agent/agent.py").is_ok());
    }

    #[test]
    fn rejects_parent_directory_entry() {
        assert!(validate_entry("../agent.py").is_err());
    }

    #[test]
    fn rejects_non_python_entry() {
        assert!(validate_entry("ai-agent/agent.sh").is_err());
    }
}
