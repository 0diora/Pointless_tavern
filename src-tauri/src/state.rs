use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModelConfig {
    pub mode: String, // "mock" | "openai_compatible"
    pub base_url: String,
    pub api_key: String,
    pub model: String,
    pub stream: bool,
    pub seed: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppSettings {
    pub vault_path: String,
    pub model: ModelConfig,
    pub allow_shell_tool: bool,
    pub allow_web_fetch: bool,
    pub auto_approve_safe_reads: bool,
    pub default_user_name: String,
    pub default_persona: String,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            vault_path: "user/data".into(),
            model: ModelConfig {
                mode: "mock".into(),
                base_url: "http://127.0.0.1:8080/v1".into(),
                api_key: String::new(),
                model: "mock-tavern-rp".into(),
                stream: true,
                seed: 42,
            },
            allow_shell_tool: false,
            allow_web_fetch: false,
            auto_approve_safe_reads: true,
            default_user_name: "Rowan".into(),
            default_persona: "A quiet cartographer who carries a brass tide-compass.".into(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ToolProposal {
    pub id: String,
    pub tool_name: String,
    pub summary: String,
    pub target_path: Option<String>,
    pub args: serde_json::Value,
    pub before_content: Option<String>,
    pub after_content: Option<String>,
    pub diff: String,
    pub status: String, // "pending" | "approved" | "rejected" | "undone"
    pub source_agent: String,
    pub subagent_id: Option<String>,
    pub created_at: String,
    pub resolved_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentTraceStep {
    pub id: String,
    pub ts: String,
    pub actor: String,
    pub subagent_id: Option<String>,
    pub kind: String,
    pub title: String,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConsoleLogEntry {
    pub id: String,
    pub ts: String,
    pub level: String,
    pub source: String,
    pub message: String,
    pub detail: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SubagentInputPacket {
    pub selected_text: String,
    pub message_ids: Vec<String>,
    pub entity_refs: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SubagentPermissions {
    pub read_workspace: bool,
    pub propose_edits: bool,
    pub allow_web_fetch: bool,
    pub allow_shell: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SubagentArtifact {
    pub id: String,
    pub kind: String,
    pub title: String,
    pub content: String,
    pub target_message_id: Option<String>,
    pub card_category: Option<String>,
    pub card_name: Option<String>,
    pub applied: Option<bool>,
    pub discarded: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SubagentSession {
    pub id: String,
    pub title: String,
    pub task_prompt: String,
    pub input_packet: SubagentInputPacket,
    pub permissions: SubagentPermissions,
    pub steps: Vec<AgentTraceStep>,
    pub artifacts: Vec<SubagentArtifact>,
    pub status: String,
    pub created_at: String,
}

pub struct InnerState {
    pub vault_root: PathBuf,
    pub active_workspace_id: String,
    pub active_branch_by_chat: HashMap<String, String>,
    pub proposals: Vec<ToolProposal>,
    pub trace: Vec<AgentTraceStep>,
    pub logs: Vec<ConsoleLogEntry>,
    pub subagents: Vec<SubagentSession>,
}

pub struct AppState(pub Mutex<InnerState>);

impl AppState {
    pub fn new(vault_root: PathBuf) -> Self {
        Self(Mutex::new(InnerState {
            vault_root,
            active_workspace_id: "iron-harbor-chronicle".into(),
            active_branch_by_chat: HashMap::new(),
            proposals: Vec::new(),
            trace: Vec::new(),
            logs: Vec::new(),
            subagents: Vec::new(),
        }))
    }
}

pub fn push_log(inner: &mut InnerState, level: &str, source: &str, message: impl Into<String>) {
    let entry = ConsoleLogEntry {
        id: format!("log_{}", uuid::Uuid::new_v4().simple()),
        ts: chrono::Utc::now().to_rfc3339(),
        level: level.into(),
        source: source.into(),
        message: message.into(),
        detail: None,
    };
    inner.logs.push(entry);
    if inner.logs.len() > 400 {
        inner.logs.remove(0);
    }
}
