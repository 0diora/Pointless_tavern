use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Component, Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WorkspaceConfig {
    pub id: String,
    pub name: String,
    pub description: Option<String>,
    pub active_chat: String,
    pub active_preset: String,
    pub user_name: String,
    pub persona: String,
    pub active_char_card: Option<String>,
    pub variables: HashMap<String, String>,
    pub rolling_summary: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FileEntry {
    pub path: String,
    pub name: String,
    pub kind: String, // "file" | "dir"
    pub size: Option<u64>,
    pub extension: Option<String>,
    pub children: Option<Vec<FileEntry>>,
}

pub fn slugify(input: &str) -> String {
    let mut out = String::new();
    let mut prev_dash = false;
    for ch in input.chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch.to_ascii_lowercase());
            prev_dash = false;
        } else if !prev_dash && !out.is_empty() {
            out.push('-');
            prev_dash = true;
        }
    }
    let trimmed = out.trim_matches('-').to_string();
    if trimmed.is_empty() {
        "untitled".into()
    } else {
        trimmed.chars().take(64).collect()
    }
}

/// Strictly confine `relative` inside `base` (rejects `..` and root escapes).
pub fn resolve_safe(base: &Path, relative: &str) -> Result<PathBuf, String> {
    let rel_path = Path::new(relative);
    let mut clean = PathBuf::new();
    for comp in rel_path.components() {
        match comp {
            Component::Normal(c) => clean.push(c),
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(format!("Path traversal rejected: {relative}"));
            }
        }
    }
    Ok(base.join(clean))
}

pub fn ensure_vault_layout(vault_root: &Path) -> Result<(), String> {
    for rel in [
        "cards/characters",
        "cards/worlds",
        "cards/scenarios",
        "presets",
        "workspaces",
    ] {
        fs::create_dir_all(vault_root.join(rel)).map_err(|e| e.to_string())?;
    }
    let g_path = vault_root.join("global-vars.json");
    if !g_path.exists() {
        fs::write(&g_path, "{}\n").map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub fn list_workspaces(vault_root: &Path) -> Vec<WorkspaceConfig> {
    let ws_root = vault_root.join("workspaces");
    let Ok(entries) = fs::read_dir(ws_root) else {
        return Vec::new();
    };
    let mut list = Vec::new();
    for entry in entries.flatten() {
        let cfg = entry.path().join("workspace.json");
        if cfg.is_file() {
            if let Ok(raw) = fs::read_to_string(&cfg) {
                if let Ok(parsed) = serde_json::from_str::<WorkspaceConfig>(&raw) {
                    list.push(parsed);
                }
            }
        }
    }
    list.sort_by(|a, b| a.name.cmp(&b.name));
    list
}

pub fn create_workspace(
    vault_root: &Path,
    name: &str,
    description: &str,
    user_name: &str,
    persona: &str,
) -> Result<WorkspaceConfig, String> {
    let id = slugify(name);
    let dir = resolve_safe(&vault_root.join("workspaces"), &id)?;
    if dir.exists() {
        return Err(format!("Workspace \"{id}\" already exists"));
    }
    for sub in [
        "characters",
        "worlds",
        "scenarios",
        "lorebooks",
        "chats",
        "assets",
    ] {
        fs::create_dir_all(dir.join(sub)).map_err(|e| e.to_string())?;
    }
    let now = chrono::Utc::now().to_rfc3339();
    let cfg = WorkspaceConfig {
        id: id.clone(),
        name: name.into(),
        description: if description.is_empty() {
            None
        } else {
            Some(description.into())
        },
        active_chat: "session-01".into(),
        active_preset: "default-rp".into(),
        user_name: user_name.into(),
        persona: persona.into(),
        active_char_card: None,
        variables: HashMap::new(),
        rolling_summary: String::new(),
        created_at: now.clone(),
        updated_at: now,
    };
    let json = serde_json::to_string_pretty(&cfg).map_err(|e| e.to_string())?;
    fs::write(dir.join("workspace.json"), json).map_err(|e| e.to_string())?;
    Ok(cfg)
}

pub fn list_dir_tree(root: &Path, rel_base: &str) -> Vec<FileEntry> {
    let Ok(entries) = fs::read_dir(root) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        let path = entry.path();
        let rel = if rel_base.is_empty() {
            name.clone()
        } else {
            format!("{rel_base}/{name}")
        };
        if path.is_dir() {
            out.push(FileEntry {
                path: rel.clone(),
                name,
                kind: "dir".into(),
                size: None,
                extension: None,
                children: Some(list_dir_tree(&path, &rel)),
            });
        } else {
            let meta = fs::metadata(&path).ok();
            let ext = path
                .extension()
                .map(|e| format!(".{}", e.to_string_lossy().to_ascii_lowercase()));
            out.push(FileEntry {
                path: rel,
                name,
                kind: "file".into(),
                size: meta.map(|m| m.len()),
                extension: ext,
                children: None,
            });
        }
    }
    out.sort_by(|a, b| match (a.kind.as_str(), b.kind.as_str()) {
        ("dir", "file") => std::cmp::Ordering::Less,
        ("file", "dir") => std::cmp::Ordering::Greater,
        _ => a.name.cmp(&b.name),
    });
    out
}

pub fn copy_dir_recursive(src: &Path, dst: &Path) -> Result<(), String> {
    fs::create_dir_all(dst).map_err(|e| e.to_string())?;
    for entry in fs::read_dir(src).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let sp = entry.path();
        let dp = dst.join(entry.file_name());
        if sp.is_dir() {
            copy_dir_recursive(&sp, &dp)?;
        } else {
            fs::copy(&sp, &dp).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}
