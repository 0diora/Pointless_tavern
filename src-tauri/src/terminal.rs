use std::path::Path;
use std::process::Command;

use crate::state::{push_log, AppSettings, InnerState};
use crate::tools::assert_tool_allowed;

pub fn run_command(inner: &mut InnerState, ws_root: &Path, settings: &AppSettings, line: &str) -> String {
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    push_log(inner, "cmd", "console", format!("> {trimmed}"));
    let mut parts = trimmed.splitn(2, char::is_whitespace);
    let cmd = parts.next().unwrap_or("").to_ascii_lowercase();
    let rest = parts.next().unwrap_or("").trim();

    let out = match cmd.as_str() {
        "/help" => "Commands: /help, /clear, /vars, /cards, /sh <cmd> (OPT-IN ONLY)".into(),
        "/clear" => {
            inner.logs.clear();
            return "Console cleared.".into();
        }
        "/sh" => {
            if let Err(msg) = assert_tool_allowed("run_shell", settings) {
                push_log(inner, "error", "shell", msg.clone());
                return msg;
            }
            let shell = if cfg!(target_os = "windows") { "cmd" } else { "sh" };
            let flag = if cfg!(target_os = "windows") { "/C" } else { "-c" };
            match Command::new(shell).arg(flag).arg(rest).current_dir(ws_root).output() {
                Ok(res) => {
                    let stdout = String::from_utf8_lossy(&res.stdout).to_string();
                    let stderr = String::from_utf8_lossy(&res.stderr).to_string();
                    format!("{stdout}{stderr}").trim().to_string()
                }
                Err(e) => format!("Shell error: {e}"),
            }
        }
        _ => format!("Command \"{cmd}\" — use /help for available commands."),
    };
    push_log(inner, "info", "console", out.clone());
    out
}
