use base64::Engine;
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use tauri::State;

use crate::cards::{
    copy_card_to_workspace as copy_card_fs, export_st_character_v2, extract_st_json_from_png,
    import_st_character_v2, list_cards as list_cards_fs, list_categories as list_categories_fs,
    load_card, save_card as save_card_fs, CardManifest, CardSummary,
};
use crate::macros::{expand_macros, MacroContext, MacroResult};
use crate::model::complete_chat;
use crate::prompt::{assemble_prompt, Lorebook, PromptPreset};
use crate::state::{push_log, AppSettings, AppState, ToolProposal};
use crate::terminal;
use crate::tools::make_unified_diff;
use crate::transcript::{append_event, replay, TranscriptState};
use crate::vault::{
    create_workspace as create_ws_fs, ensure_vault_layout, list_dir_tree,
    list_workspaces as list_ws_fs, resolve_safe, slugify, FileEntry, WorkspaceConfig,
};

fn ws_root(vault_root: &std::path::Path, ws_id: &str) -> Result<PathBuf, String> {
    resolve_safe(&vault_root.join("workspaces"), ws_id)
}

fn read_settings(vault_root: &std::path::Path) -> AppSettings {
    fs::read_to_string(vault_root.join("settings.json"))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn read_presets(vault_root: &std::path::Path) -> Vec<PromptPreset> {
    let Ok(entries) = fs::read_dir(vault_root.join("presets")) else {
        return Vec::new();
    };
    entries
        .flatten()
        .filter(|e| e.path().extension().and_then(|x| x.to_str()) == Some("json"))
        .filter_map(|e| fs::read_to_string(e.path()).ok())
        .filter_map(|s| serde_json::from_str::<PromptPreset>(&s).ok())
        .collect()
}

fn read_lorebooks(ws_dir: &std::path::Path) -> Vec<Lorebook> {
    let Ok(entries) = fs::read_dir(ws_dir.join("lorebooks")) else {
        return Vec::new();
    };
    entries
        .flatten()
        .filter(|e| e.path().extension().and_then(|x| x.to_str()) == Some("json"))
        .filter_map(|e| fs::read_to_string(e.path()).ok())
        .filter_map(|s| serde_json::from_str::<Lorebook>(&s).ok())
        .collect()
}

#[tauri::command]
pub fn get_snapshot(state: State<'_, AppState>) -> Result<serde_json::Value, String> {
    let inner = state.0.lock().map_err(|e| e.to_string())?;
    ensure_vault_layout(&inner.vault_root)?;
    let workspaces = list_ws_fs(&inner.vault_root);
    let active = workspaces
        .iter()
        .find(|w| w.id == inner.active_workspace_id)
        .or_else(|| workspaces.first())
        .cloned();
    let global_vars: HashMap<String, String> = fs::read_to_string(inner.vault_root.join("global-vars.json"))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();
    Ok(serde_json::json!({
        "vault_path": inner.vault_root.to_string_lossy(),
        "categories": list_categories_fs(&inner.vault_root),
        "workspaces": workspaces,
        "active_workspace": active,
        "presets": read_presets(&inner.vault_root),
        "global_vars": global_vars,
        "settings": read_settings(&inner.vault_root)
    }))
}

#[tauri::command]
pub fn save_settings(state: State<'_, AppState>, settings: AppSettings) -> Result<AppSettings, String> {
    let mut inner = state.0.lock().map_err(|e| e.to_string())?;
    let json = serde_json::to_string_pretty(&settings).map_err(|e| e.to_string())?;
    fs::write(inner.vault_root.join("settings.json"), json).map_err(|e| e.to_string())?;
    push_log(&mut inner, "info", "settings", "Settings saved");
    Ok(settings)
}

#[tauri::command]
pub fn list_categories(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    let inner = state.0.lock().map_err(|e| e.to_string())?;
    Ok(list_categories_fs(&inner.vault_root))
}

#[tauri::command]
pub fn create_category(state: State<'_, AppState>, name: String) -> Result<Vec<String>, String> {
    let inner = state.0.lock().map_err(|e| e.to_string())?;
    let dir = resolve_safe(&inner.vault_root.join("cards"), &slugify(&name))?;
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    Ok(list_categories_fs(&inner.vault_root))
}

#[tauri::command]
pub fn create_workspace(state: State<'_, AppState>, name: String, description: Option<String>) -> Result<WorkspaceConfig, String> {
    let mut inner = state.0.lock().map_err(|e| e.to_string())?;
    let settings = read_settings(&inner.vault_root);
    let ws = create_ws_fs(
        &inner.vault_root,
        &name,
        description.as_deref().unwrap_or(""),
        &settings.default_user_name,
        &settings.default_persona,
    )?;
    inner.active_workspace_id = ws.id.clone();
    Ok(ws)
}

#[tauri::command]
pub fn select_workspace(state: State<'_, AppState>, id: String) -> Result<WorkspaceConfig, String> {
    let mut inner = state.0.lock().map_err(|e| e.to_string())?;
    let dir = ws_root(&inner.vault_root, &id)?;
    let raw = fs::read_to_string(dir.join("workspace.json")).map_err(|e| e.to_string())?;
    let ws: WorkspaceConfig = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
    inner.active_workspace_id = id;
    inner.proposals.clear();
    inner.active_branch_by_chat.clear();
    Ok(ws)
}

#[tauri::command]
pub fn list_workspace_files(state: State<'_, AppState>) -> Result<Vec<FileEntry>, String> {
    let inner = state.0.lock().map_err(|e| e.to_string())?;
    let dir = ws_root(&inner.vault_root, &inner.active_workspace_id)?;
    Ok(list_dir_tree(&dir, ""))
}

#[tauri::command]
pub fn read_workspace_file(state: State<'_, AppState>, path: String) -> Result<String, String> {
    let inner = state.0.lock().map_err(|e| e.to_string())?;
    let dir = ws_root(&inner.vault_root, &inner.active_workspace_id)?;
    let target = resolve_safe(&dir, &path)?;
    fs::read_to_string(target).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn write_workspace_file(state: State<'_, AppState>, path: String, content: String) -> Result<serde_json::Value, String> {
    let inner = state.0.lock().map_err(|e| e.to_string())?;
    let dir = ws_root(&inner.vault_root, &inner.active_workspace_id)?;
    let target = resolve_safe(&dir, &path)?;
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::write(&target, &content).map_err(|e| e.to_string())?;
    Ok(serde_json::json!({ "path": path, "size": content.len() }))
}

#[tauri::command]
pub fn delete_workspace_file(state: State<'_, AppState>, path: String) -> Result<serde_json::Value, String> {
    let inner = state.0.lock().map_err(|e| e.to_string())?;
    let dir = ws_root(&inner.vault_root, &inner.active_workspace_id)?;
    let target = resolve_safe(&dir, &path)?;
    if target.is_dir() {
        fs::remove_dir_all(&target).map_err(|e| e.to_string())?;
    } else if target.exists() {
        fs::remove_file(&target).map_err(|e| e.to_string())?;
    }
    Ok(serde_json::json!({ "ok": true }))
}

#[tauri::command]
pub fn list_cards(state: State<'_, AppState>, category: Option<String>, source: Option<String>) -> Result<Vec<CardSummary>, String> {
    let inner = state.0.lock().map_err(|e| e.to_string())?;
    let ws = ws_root(&inner.vault_root, &inner.active_workspace_id)?;
    Ok(list_cards_fs(
        &inner.vault_root,
        &ws,
        category.as_deref(),
        source.as_deref().unwrap_or("library"),
    ))
}

#[tauri::command]
pub fn get_card(state: State<'_, AppState>, category: String, id: String, source: Option<String>) -> Result<CardManifest, String> {
    let inner = state.0.lock().map_err(|e| e.to_string())?;
    let base = if source.as_deref() == Some("workspace") {
        ws_root(&inner.vault_root, &inner.active_workspace_id)?
    } else {
        inner.vault_root.join("cards")
    };
    let dir = resolve_safe(&base, &format!("{category}/{id}"))?;
    load_card(&dir, &category)
}

#[tauri::command]
pub fn save_card(state: State<'_, AppState>, card: CardManifest, source: Option<String>) -> Result<CardManifest, String> {
    let inner = state.0.lock().map_err(|e| e.to_string())?;
    let base = if source.as_deref() == Some("workspace") {
        ws_root(&inner.vault_root, &inner.active_workspace_id)?
    } else {
        inner.vault_root.join("cards")
    };
    let dir = resolve_safe(&base, &format!("{}/{}", slugify(&card.category), slugify(&card.id)))?;
    save_card_fs(&dir, card)
}

#[tauri::command]
pub fn copy_card_to_workspace(state: State<'_, AppState>, category: String, id: String, overwrite: Option<bool>) -> Result<serde_json::Value, String> {
    let mut inner = state.0.lock().map_err(|e| e.to_string())?;
    let ws = ws_root(&inner.vault_root, &inner.active_workspace_id)?;
    let (target_path, card) = copy_card_fs(&inner.vault_root, &ws, &category, &id, overwrite.unwrap_or(true))?;
    push_log(&mut inner, "info", "cards", format!("Copied {category}/{id} -> workspace/{target_path}"));
    Ok(serde_json::json!({ "target_path": target_path, "card": card }))
}

#[tauri::command]
pub fn import_st_card_json(state: State<'_, AppState>, raw: serde_json::Value, category: Option<String>) -> Result<serde_json::Value, String> {
    let inner = state.0.lock().map_err(|e| e.to_string())?;
    let cat = category.unwrap_or_else(|| "characters".into());
    let rep = import_st_character_v2(&raw, &cat);
    let dir = resolve_safe(&inner.vault_root.join("cards"), &format!("{cat}/{}", rep.item.id))?;
    let saved = save_card_fs(&dir, rep.item)?;
    Ok(serde_json::json!({ "item": saved, "warnings": rep.warnings, "format": rep.format }))
}

#[tauri::command]
pub fn import_st_card_png(state: State<'_, AppState>, png_base64: String, category: Option<String>) -> Result<serde_json::Value, String> {
    let inner = state.0.lock().map_err(|e| e.to_string())?;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(png_base64.trim())
        .map_err(|e| e.to_string())?;
    let (json, kw) = extract_st_json_from_png(&bytes)?;
    let cat = category.unwrap_or_else(|| "characters".into());
    let mut rep = import_st_character_v2(&json, &cat);
    let dir = resolve_safe(&inner.vault_root.join("cards"), &format!("{cat}/{}", rep.item.id))?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    fs::write(dir.join("avatar.png"), &bytes).map_err(|e| e.to_string())?;
    rep.item.avatar = Some("avatar.png".into());
    let saved = save_card_fs(&dir, rep.item)?;
    Ok(serde_json::json!({ "item": saved, "warnings": rep.warnings, "format": format!("png:{kw}") }))
}

#[tauri::command]
pub fn export_st_card(state: State<'_, AppState>, category: String, id: String, source: Option<String>) -> Result<serde_json::Value, String> {
    let inner = state.0.lock().map_err(|e| e.to_string())?;
    let base = if source.as_deref() == Some("workspace") {
        ws_root(&inner.vault_root, &inner.active_workspace_id)?
    } else {
        inner.vault_root.join("cards")
    };
    let card = load_card(&resolve_safe(&base, &format!("{category}/{id}"))?, &category)?;
    let (payload, warnings) = export_st_character_v2(&card);
    Ok(serde_json::json!({ "payload": payload, "warnings": warnings }))
}

#[tauri::command]
pub fn get_transcript(state: State<'_, AppState>, chat_id: Option<String>, branch_id: Option<String>) -> Result<TranscriptState, String> {
    let mut inner = state.0.lock().map_err(|e| e.to_string())?;
    let cid = chat_id.unwrap_or_else(|| "session-01".into());
    let ws = ws_root(&inner.vault_root, &inner.active_workspace_id)?;
    let bid = branch_id
        .or_else(|| inner.active_branch_by_chat.get(&cid).cloned())
        .unwrap_or_else(|| "main".into());
    inner.active_branch_by_chat.insert(cid.clone(), bid.clone());
    Ok(replay(&ws.join("chats").join(format!("{cid}.jsonl")), &cid, &bid))
}

#[tauri::command]
pub fn revise_message(state: State<'_, AppState>, message_id: String, content: String, reason: Option<String>) -> Result<TranscriptState, String> {
    let inner = state.0.lock().map_err(|e| e.to_string())?;
    let cid = "session-01";
    let bid = inner.active_branch_by_chat.get(cid).cloned().unwrap_or_else(|| "main".into());
    let path = ws_root(&inner.vault_root, &inner.active_workspace_id)?.join("chats").join(format!("{cid}.jsonl"));
    append_event(
        &path,
        serde_json::json!({
            "type": "message_revised",
            "branch_id": bid,
            "message_id": message_id,
            "rev_id": format!("rev_{}", uuid::Uuid::new_v4().simple()),
            "content": content,
            "reason": reason.unwrap_or_else(|| "edit".into())
        }),
    )?;
    Ok(replay(&path, cid, &bid))
}

#[tauri::command]
pub fn preview_macros(state: State<'_, AppState>, template: String, seed: Option<u64>) -> Result<MacroResult, String> {
    let inner = state.0.lock().map_err(|e| e.to_string())?;
    let settings = read_settings(&inner.vault_root);
    let global_vars: HashMap<String, String> = fs::read_to_string(inner.vault_root.join("global-vars.json"))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();
    let ctx = MacroContext {
        user: &settings.default_user_name,
        char_name: "Assistant",
        persona: &settings.default_persona,
        model: &settings.model.model,
        active_card: None,
        local_vars: HashMap::new(),
        global_vars,
        seed: seed.unwrap_or(settings.model.seed),
    };
    Ok(expand_macros(&template, &ctx))
}

#[tauri::command]
pub async fn send_chat_turn(
    state: State<'_, AppState>,
    content: String,
    mode: String,
) -> Result<serde_json::Value, String> {
    let (settings, preset, ws_cards, lorebooks, history, chat_path, branch_id, ws_dir, global_vars, active_char_ref, chat_id) = {
        let inner = state.0.lock().map_err(|e| e.to_string())?;
        let ws_dir = ws_root(&inner.vault_root, &inner.active_workspace_id)?;
        let ws_cfg: Option<WorkspaceConfig> = fs::read_to_string(ws_dir.join("workspace.json"))
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok());
        let active_char_ref = ws_cfg.as_ref().and_then(|w| w.active_char_card.clone());
        let chat_id = ws_cfg
            .as_ref()
            .and_then(|w| w.active_chat.clone())
            .unwrap_or_else(|| "session-01".into());
        let global_vars: HashMap<String, String> = fs::read_to_string(inner.vault_root.join("global-vars.json"))
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();
        let settings = read_settings(&inner.vault_root);
        let presets = read_presets(&inner.vault_root);
        let preset = presets
            .first()
            .cloned()
            .ok_or_else(|| "No prompt presets found".to_string())?;
        let summaries = list_cards_fs(&inner.vault_root, &ws_dir, None, "workspace");
        let cards: Vec<CardManifest> = summaries
            .iter()
            .filter_map(|s| load_card(&ws_dir.join(&s.category).join(&s.id), &s.category).ok())
            .collect();
        let lorebooks = read_lorebooks(&ws_dir);
        let chat_path = ws_dir.join("chats").join(format!("{chat_id}.jsonl"));
        let branch_id = inner.active_branch_by_chat.get(&chat_id).cloned().unwrap_or_else(|| "main".into());
        let pre = replay(&chat_path, &chat_id, &branch_id);
        let prev_id = pre.messages.last().map(|m| m.id.clone());
        if !content.trim().is_empty() && mode != "agent" {
            append_event(
                &chat_path,
                serde_json::json!({
                    "type": "message_added",
                    "branch_id": branch_id,
                    "message_id": format!("msg_{}", uuid::Uuid::new_v4().simple()),
                    "parent_id": prev_id,
                    "role": "user",
                    "speaker": settings.default_user_name,
                    "content": content,
                    "untrusted": true
                }),
            )?;
        }
        let history = replay(&chat_path, &chat_id, &branch_id);
        (settings, preset, cards, lorebooks, history, chat_path, branch_id, ws_dir, global_vars, active_char_ref, chat_id)
    };

    let active_card = active_char_ref
        .as_deref()
        .and_then(|ref_id| ws_cards.iter().find(|c| format!("{}/{}", c.category, c.id) == ref_id))
        .or_else(|| ws_cards.iter().find(|c| c.category == "characters"))
        .or_else(|| ws_cards.first());
    let char_name = active_card.map(|c| c.name.as_str()).unwrap_or("Assistant");
    let assembled = assemble_prompt(
        &preset,
        &ws_cards,
        active_card,
        &lorebooks,
        &history.messages,
        &settings.default_user_name,
        &settings.default_persona,
        &history.rolling_summary,
        history.local_vars.clone(),
        global_vars,
        &settings.model.model,
        settings.model.seed,
    );

    if mode == "agent" {
        let diff = make_unified_diff("lorebooks/harbor-factions.json", Some(""), Some(&content));
        let prop = ToolProposal {
            id: format!("prop_{}", uuid::Uuid::new_v4().simple()),
            tool_name: "create_lore".into(),
            summary: format!("Draft lore entry from: {}", content.chars().take(48).collect::<String>()),
            target_path: Some("lorebooks/harbor-factions.json".into()),
            args: serde_json::json!({ "content": content }),
            before_content: Some(String::new()),
            after_content: Some(content.clone()),
            diff,
            status: "pending".into(),
            source_agent: "main_agent".into(),
            subagent_id: None,
            created_at: chrono::Utc::now().to_rfc3339(),
            resolved_at: None,
        };
        let mut inner = state.0.lock().map_err(|e| e.to_string())?;
        inner.proposals.insert(0, prop.clone());
        let tr = replay(&ws_dir.join("chats").join(format!("{chat_id}.jsonl")), &chat_id, &branch_id);
        return Ok(serde_json::json!({ "text": "Proposal queued in Inspector -> Diffs.", "prompt": assembled, "proposal": prop, "transcript": tr }));
    }

    let reply = complete_chat(
        &settings.model,
        char_name,
        &content,
        &assembled,
        preset.temperature,
        preset.top_p,
    )
    .await?;

    let parent_id = history.messages.last().map(|m| m.id.clone());
    append_event(
        &chat_path,
        serde_json::json!({
            "type": "message_added",
            "branch_id": branch_id,
            "message_id": format!("msg_{}", uuid::Uuid::new_v4().simple()),
            "parent_id": parent_id,
            "role": "assistant",
            "speaker": char_name,
            "content": reply,
            "untrusted": true
        }),
    )?;
    let updated = replay(&chat_path, &chat_id, &branch_id);
    Ok(serde_json::json!({ "text": reply, "prompt": assembled, "transcript": updated }))
}

#[tauri::command]
pub fn list_proposals(state: State<'_, AppState>) -> Result<Vec<ToolProposal>, String> {
    Ok(state.0.lock().map_err(|e| e.to_string())?.proposals.clone())
}

#[tauri::command]
pub fn get_logs(state: State<'_, AppState>) -> Result<Vec<crate::state::ConsoleLogEntry>, String> {
    Ok(state.0.lock().map_err(|e| e.to_string())?.logs.clone())
}

#[tauri::command]
pub fn run_command(state: State<'_, AppState>, line: String) -> Result<serde_json::Value, String> {
    let mut inner = state.0.lock().map_err(|e| e.to_string())?;
    let ws = ws_root(&inner.vault_root, &inner.active_workspace_id)?;
    let settings = read_settings(&inner.vault_root);
    let output = terminal::run_command(&mut inner, &ws, &settings, &line);
    Ok(serde_json::json!({ "logs": inner.logs, "output": output }))
}
