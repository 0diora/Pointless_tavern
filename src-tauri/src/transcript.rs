use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::Path;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MessageRevision {
    pub rev_id: String,
    pub content: String,
    pub speaker: Option<String>,
    pub edited_at: String,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TranscriptMessage {
    pub id: String,
    pub branch_id: String,
    pub parent_id: Option<String>,
    pub role: String,
    pub speaker: String,
    pub content: String,
    pub revisions: Vec<MessageRevision>,
    pub active_rev_index: usize,
    pub swipes: Vec<String>,
    pub active_swipe_index: usize,
    pub deleted: bool,
    pub created_at: String,
    pub untrusted: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TranscriptBranch {
    pub id: String,
    pub name: String,
    pub from_branch_id: Option<String>,
    pub fork_message_id: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TranscriptState {
    pub chat_id: String,
    pub active_branch_id: String,
    pub branches: Vec<TranscriptBranch>,
    pub messages: Vec<TranscriptMessage>,
    pub all_events_count: usize,
    pub rolling_summary: String,
    pub local_vars: HashMap<String, String>,
}

pub fn read_events(path: &Path) -> Vec<serde_json::Value> {
    let Ok(raw) = fs::read_to_string(path) else {
        return Vec::new();
    };
    raw.lines()
        .filter_map(|l| {
            let t = l.trim();
            if t.is_empty() {
                None
            } else {
                serde_json::from_str::<serde_json::Value>(t).ok()
            }
        })
        .collect()
}

pub fn append_event(path: &Path, mut ev: serde_json::Value) -> Result<serde_json::Value, String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let existing = read_events(path);
    let seq = existing
        .last()
        .and_then(|e| e.get("seq").and_then(|v| v.as_u64()))
        .map(|s| s + 1)
        .unwrap_or(0);
    if let Some(obj) = ev.as_object_mut() {
        obj.insert("event_id".into(), serde_json::json!(format!("ev_{}", uuid::Uuid::new_v4().simple())));
        obj.insert("seq".into(), serde_json::json!(seq));
        obj.insert("ts".into(), serde_json::json!(chrono::Utc::now().to_rfc3339()));
    }
    let mut file = OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
        .map_err(|e| e.to_string())?;
    writeln!(file, "{}", serde_json::to_string(&ev).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    Ok(ev)
}

pub fn replay(path: &Path, chat_id: &str, requested_branch: &str) -> TranscriptState {
    let events = read_events(path);
    let mut branches: HashMap<String, TranscriptBranch> = HashMap::new();
    let mut msgs: HashMap<String, TranscriptMessage> = HashMap::new();
    let mut order: Vec<String> = Vec::new();
    let mut summaries: HashMap<String, String> = HashMap::new();

    branches.insert(
        "main".into(),
        TranscriptBranch {
            id: "main".into(),
            name: "main".into(),
            from_branch_id: None,
            fork_message_id: None,
            created_at: chrono::Utc::now().to_rfc3339(),
        },
    );

    for ev in &events {
        let ev_type = ev.get("type").and_then(|v| v.as_str()).unwrap_or("");
        let branch_id = ev.get("branch_id").and_then(|v| v.as_str()).unwrap_or("main").to_string();
        let ts = ev.get("ts").and_then(|v| v.as_str()).unwrap_or("").to_string();
        match ev_type {
            "branch_created" => {
                let from_b = ev.get("from_branch_id").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(String::from);
                let fork = ev.get("fork_message_id").and_then(|v| v.as_str()).map(String::from);
                let name = ev.get("name").and_then(|v| v.as_str()).unwrap_or(&branch_id).to_string();
                branches.insert(
                    branch_id.clone(),
                    TranscriptBranch {
                        id: branch_id,
                        name,
                        from_branch_id: from_b,
                        fork_message_id: fork,
                        created_at: ts,
                    },
                );
            }
            "message_added" => {
                let mid = ev.get("message_id").and_then(|v| v.as_str()).unwrap_or("").to_string();
                let content = ev.get("content").and_then(|v| v.as_str()).unwrap_or("").to_string();
                let speaker = ev.get("speaker").and_then(|v| v.as_str()).unwrap_or("").to_string();
                let role = ev.get("role").and_then(|v| v.as_str()).unwrap_or("user").to_string();
                let parent = ev.get("parent_id").and_then(|v| v.as_str()).map(String::from);
                order.push(mid.clone());
                msgs.insert(
                    mid.clone(),
                    TranscriptMessage {
                        id: mid.clone(),
                        branch_id,
                        parent_id: parent,
                        role,
                        speaker: speaker.clone(),
                        content: content.clone(),
                        revisions: vec![MessageRevision {
                            rev_id: format!("{mid}_r0"),
                            content: content.clone(),
                            speaker: Some(speaker),
                            edited_at: ts.clone(),
                            reason: Some("initial".into()),
                        }],
                        active_rev_index: 0,
                        swipes: vec![content],
                        active_swipe_index: 0,
                        deleted: false,
                        created_at: ts,
                        untrusted: true,
                    },
                );
            }
            "message_revised" => {
                let mid = ev.get("message_id").and_then(|v| v.as_str()).unwrap_or("");
                if let Some(m) = msgs.get_mut(mid) {
                    let content = ev.get("content").and_then(|v| v.as_str()).unwrap_or("").to_string();
                    let rev_id = ev.get("rev_id").and_then(|v| v.as_str()).unwrap_or("rev").to_string();
                    let reason = ev.get("reason").and_then(|v| v.as_str()).map(String::from);
                    m.revisions.push(MessageRevision {
                        rev_id,
                        content: content.clone(),
                        speaker: Some(m.speaker.clone()),
                        edited_at: ts,
                        reason,
                    });
                    m.active_rev_index = m.revisions.len() - 1;
                    m.content = content;
                }
            }
            "revision_selected" => {
                let mid = ev.get("message_id").and_then(|v| v.as_str()).unwrap_or("");
                let idx = ev.get("rev_index").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
                if let Some(m) = msgs.get_mut(mid) {
                    if idx < m.revisions.len() {
                        m.active_rev_index = idx;
                        m.content = m.revisions[idx].content.clone();
                    }
                }
            }
            "message_deleted" => {
                let mid = ev.get("message_id").and_then(|v| v.as_str()).unwrap_or("");
                let del = ev.get("deleted").and_then(|v| v.as_bool()).unwrap_or(true);
                if let Some(m) = msgs.get_mut(mid) {
                    m.deleted = del;
                }
            }
            "summary_updated" => {
                let s = ev.get("summary").and_then(|v| v.as_str()).unwrap_or("").to_string();
                summaries.insert(branch_id, s);
            }
            _ => {}
        }
    }

    let active_b = if branches.contains_key(requested_branch) {
        requested_branch.to_string()
    } else {
        "main".into()
    };

    fn collect(
        b: &str,
        max_id: Option<&str>,
        branches: &HashMap<String, TranscriptBranch>,
        msgs: &HashMap<String, TranscriptMessage>,
        order: &[String],
    ) -> Vec<TranscriptMessage> {
        let mut combined = Vec::new();
        if let Some(meta) = branches.get(b) {
            if let Some(parent) = &meta.from_branch_id {
                if parent != b && branches.contains_key(parent) {
                    combined.extend(collect(parent, meta.fork_message_id.as_deref(), branches, msgs, order));
                }
            }
        }
        for id in order {
            if let Some(m) = msgs.get(id) {
                if m.branch_id == b {
                    combined.push(m.clone());
                }
            }
        }
        if let Some(stop) = max_id {
            if let Some(pos) = combined.iter().position(|m| m.id == stop) {
                combined.truncate(pos + 1);
            }
        }
        combined
    }

    let messages = collect(&active_b, None, &branches, &msgs, &order);
    let mut b_list: Vec<TranscriptBranch> = branches.into_values().collect();
    b_list.sort_by(|a, b| a.created_at.cmp(&b.created_at));

    TranscriptState {
        chat_id: chat_id.into(),
        active_branch_id: active_b.clone(),
        branches: b_list,
        messages,
        all_events_count: events.len(),
        rolling_summary: summaries.get(&active_b).cloned().unwrap_or_default(),
        local_vars: HashMap::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn revisions_and_undo_keep_history() {
        let path = std::env::temp_dir().join(format!("pt_rev_{}.jsonl", uuid::Uuid::new_v4().simple()));
        append_event(
            &path,
            serde_json::json!({
                "type": "message_added", "branch_id": "main", "message_id": "m1",
                "parent_id": null, "role": "user", "speaker": "Rowan", "content": "v1"
            }),
        ).unwrap();
        append_event(
            &path,
            serde_json::json!({
                "type": "message_revised", "branch_id": "main", "message_id": "m1",
                "rev_id": "r2", "content": "v2", "reason": "edit"
            }),
        ).unwrap();
        let st = replay(&path, "test", "main");
        assert_eq!(st.messages[0].content, "v2");
        assert_eq!(st.messages[0].revisions.len(), 2);
        let _ = fs::remove_file(path);
    }
}
