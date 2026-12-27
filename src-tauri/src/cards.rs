use base64::Engine;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;

use crate::vault::{copy_dir_recursive, resolve_safe, slugify};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SectionActivation {
    pub always: Option<bool>,
    pub keywords: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SectionPromptMeta {
    pub include_in_prompt: bool,
    pub priority: i32,
    pub role: Option<String>,
    pub depth: Option<i32>,
    pub activation: Option<SectionActivation>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CardSection {
    pub id: String,
    pub title: String,
    #[serde(rename = "type")]
    pub section_type: String,
    pub file: Option<String>,
    #[serde(default)]
    pub content: String,
    pub prompt: Option<SectionPromptMeta>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CardManifest {
    pub id: String,
    pub name: String,
    pub category: String,
    #[serde(default)]
    pub tags: Vec<String>,
    pub avatar: Option<String>,
    pub version: Option<String>,
    pub creator: Option<String>,
    #[serde(default)]
    pub sections: Vec<CardSection>,
    pub extensions: Option<serde_json::Value>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CardSummary {
    pub id: String,
    pub name: String,
    pub category: String,
    pub tags: Vec<String>,
    pub avatar: Option<String>,
    pub summary: String,
    pub section_count: usize,
    pub path: String,
    pub source: String,
    pub in_workspace: bool,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ImportReport<T> {
    pub item: T,
    pub warnings: Vec<String>,
    pub format: String,
}

/// Discover arbitrary folder categories under `user/data/cards/` (never hardcoded).
pub fn list_categories(vault_root: &Path) -> Vec<String> {
    let cards_root = vault_root.join("cards");
    let Ok(entries) = fs::read_dir(cards_root) else {
        return Vec::new();
    };
    let mut all = Vec::new();
    for e in entries.flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        if e.path().is_dir() && !name.starts_with('.') {
            all.push(name);
        }
    }
    let mut ordered = Vec::new();
    for pref in ["characters", "worlds", "scenarios"] {
        if all.iter().any(|x| x == pref) {
            ordered.push(pref.to_string());
        }
    }
    all.sort();
    for d in all {
        if !ordered.contains(&d) {
            ordered.push(d);
        }
    }
    ordered
}

pub fn load_card(card_dir: &Path, category: &str) -> Result<CardManifest, String> {
    let raw = fs::read_to_string(card_dir.join("card.json")).map_err(|e| e.to_string())?;
    let mut card: CardManifest = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
    card.category = category.into();
    for sec in &mut card.sections {
        if let Some(file_rel) = &sec.file {
            if let Ok(sec_path) = resolve_safe(card_dir, file_rel) {
                if sec_path.is_file() {
                    if let Ok(txt) = fs::read_to_string(&sec_path) {
                        sec.content = txt;
                    }
                }
            }
        }
    }
    Ok(card)
}

pub fn save_card(card_dir: &Path, mut card: CardManifest) -> Result<CardManifest, String> {
    fs::create_dir_all(card_dir).map_err(|e| e.to_string())?;
    card.updated_at = chrono::Utc::now().to_rfc3339();
    let mut disk_card = card.clone();
    for sec in &mut disk_card.sections {
        if let Some(file_rel) = &sec.file {
            let sec_path = resolve_safe(card_dir, file_rel)?;
            if let Some(parent) = sec_path.parent() {
                fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
            fs::write(&sec_path, &sec.content).map_err(|e| e.to_string())?;
            sec.content.clear();
        }
    }
    let json = serde_json::to_string_pretty(&disk_card).map_err(|e| e.to_string())?;
    fs::write(card_dir.join("card.json"), json).map_err(|e| e.to_string())?;
    Ok(card)
}

pub fn list_cards(
    vault_root: &Path,
    ws_root: &Path,
    category: Option<&str>,
    source: &str,
) -> Vec<CardSummary> {
    let base = if source == "workspace" {
        ws_root.to_path_buf()
    } else {
        vault_root.join("cards")
    };
    let cats: Vec<String> = match category {
        Some(c) if c != "all" => vec![c.to_string()],
        _ => fs::read_dir(&base)
            .ok()
            .into_iter()
            .flatten()
            .flatten()
            .filter_map(|e| {
                let name = e.file_name().to_string_lossy().to_string();
                if e.path().is_dir()
                    && !name.starts_with('.')
                    && !["lorebooks", "chats", "assets"].contains(&name.as_str())
                {
                    Some(name)
                } else {
                    None
                }
            })
            .collect(),
    };
    let mut out = Vec::new();
    for cat in cats {
        let Ok(entries) = fs::read_dir(base.join(&cat)) else {
            continue;
        };
        for entry in entries.flatten() {
            let card_dir = entry.path();
            if !card_dir.join("card.json").is_file() {
                continue;
            }
            let entry_name = entry.file_name().to_string_lossy().to_string();
            if let Ok(card) = load_card(&card_dir, &cat) {
                let first_text = card
                    .sections
                    .iter()
                    .find(|s| !s.content.trim().is_empty())
                    .map(|s| s.content.replace('\n', " "))
                    .unwrap_or_default();
                let in_ws = ws_root.join(&cat).join(&entry_name).join("card.json").is_file();
                out.push(CardSummary {
                    id: card.id,
                    name: card.name,
                    category: cat.clone(),
                    tags: card.tags,
                    avatar: card.avatar,
                    summary: first_text.chars().take(140).collect(),
                    section_count: card.sections.len(),
                    path: format!("{cat}/{entry_name}"),
                    source: source.into(),
                    in_workspace: in_ws,
                    updated_at: card.updated_at,
                });
            }
        }
    }
    out.sort_by(|a, b| a.name.cmp(&b.name));
    out
}

/// Deep-copy a card bundle from Library into the active Workspace (never moves/links original).
pub fn copy_card_to_workspace(
    vault_root: &Path,
    ws_root: &Path,
    category: &str,
    id: &str,
    overwrite: bool,
) -> Result<(String, CardManifest), String> {
    let src = resolve_safe(&vault_root.join("cards"), &format!("{category}/{id}"))?;
    if !src.exists() {
        return Err(format!("Library card not found: {category}/{id}"));
    }
    let dst = resolve_safe(ws_root, &format!("{category}/{id}"))?;
    if dst.exists() {
        if !overwrite {
            return Err(format!("Card already exists in workspace: {category}/{id}"));
        }
        fs::remove_dir_all(&dst).map_err(|e| e.to_string())?;
    }
    copy_dir_recursive(&src, &dst)?;
    let card = load_card(&dst, category)?;
    Ok((format!("{category}/{id}"), card))
}

/// Extract base64 JSON payload from PNG `tEXt` chunks (`ccv3` or `chara`).
pub fn extract_st_json_from_png(bytes: &[u8]) -> Result<(serde_json::Value, String), String> {
    const SIG: [u8; 8] = [137, 80, 78, 71, 13, 10, 26, 10];
    if bytes.len() < 8 || bytes[..8] != SIG {
        return Err("Invalid PNG signature".into());
    }
    let mut off = 8usize;
    let mut chara: Option<String> = None;
    let mut ccv3: Option<String> = None;
    while off + 8 <= bytes.len() {
        let len = u32::from_be_bytes([bytes[off], bytes[off + 1], bytes[off + 2], bytes[off + 3]])
            as usize;
        let ctype = &bytes[off + 4..off + 8];
        let start = off + 8;
        let end = start + len;
        if end + 4 > bytes.len() {
            break;
        }
        if ctype == b"tEXt" {
            let chunk = &bytes[start..end];
            if let Some(nul) = chunk.iter().position(|&b| b == 0) {
                let key = String::from_utf8_lossy(&chunk[..nul]).to_string();
                let val = String::from_utf8_lossy(&chunk[nul + 1..]).to_string();
                if key == "ccv3" {
                    ccv3 = Some(val);
                } else if key == "chara" {
                    chara = Some(val);
                }
            }
        }
        off = end + 4;
        if ctype == b"IEND" {
            break;
        }
    }
    let (kw, b64) = match (ccv3, chara) {
        (Some(v), _) => ("ccv3", v),
        (None, Some(v)) => ("chara", v),
        _ => return Err("No chara/ccv3 tEXt chunk found in PNG".into()),
    };
    let decoded = base64::engine::general_purpose::STANDARD
        .decode(b64.trim())
        .map_err(|e| e.to_string())?;
    let val: serde_json::Value = serde_json::from_slice(&decoded).map_err(|e| e.to_string())?;
    Ok((val, kw.into()))
}

/// Import SillyTavern Character v2 JSON into universal sectioned CardManifest.
pub fn import_st_character_v2(
    raw: &serde_json::Value,
    category: &str,
) -> ImportReport<CardManifest> {
    let mut warnings = Vec::new();
    let spec = raw.get("spec").and_then(|v| v.as_str()).unwrap_or("");
    let is_v2 = spec == "chara_card_v2" || spec == "chara_card_v3";
    let data = if is_v2 {
        raw.get("data").unwrap_or(raw)
    } else {
        warnings.push("Source JSON lacks spec=chara_card_v2; imported using v1 fallback.".into());
        raw
    };
    let get_s = |k: &str| {
        data.get(k)
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string()
    };
    let name = {
        let n = get_s("name");
        if n.is_empty() {
            "Imported Character".into()
        } else {
            n
        }
    };
    let mut sections = Vec::new();
    let mut push = |id: &str, title: &str, stype: &str, content: String, role: &str, prio: i32, inc: bool| {
        if content.trim().is_empty() {
            return;
        }
        sections.push(CardSection {
            id: id.into(),
            title: title.into(),
            section_type: stype.into(),
            file: None,
            content,
            prompt: Some(SectionPromptMeta {
                include_in_prompt: inc,
                priority: prio,
                role: Some(role.into()),
                depth: None,
                activation: Some(SectionActivation {
                    always: Some(inc),
                    keywords: None,
                }),
            }),
        });
    };

    push("sec_description", "Description", "markdown", get_s("description"), "description", 100, true);
    push("sec_personality", "Personality", "markdown", get_s("personality"), "personality", 90, true);
    push("sec_scenario", "Scenario", "markdown", get_s("scenario"), "scenario", 85, true);
    push("sec_greeting", "First Message", "markdown", get_s("first_mes"), "greeting", 50, false);
    push("sec_examples", "Dialogue Examples", "chat_examples", get_s("mes_example"), "examples", 40, true);
    push("sec_sys", "System Prompt Override", "markdown", get_s("system_prompt"), "system_override", 110, true);
    push("sec_post", "Post-History Instructions", "markdown", get_s("post_history_instructions"), "post_history", 20, true);
    push("sec_notes", "Creator Notes", "markdown", get_s("creator_notes"), "notes", 10, false);

    let tags = data
        .get("tags")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|t| t.as_str().map(String::from))
                .collect()
        })
        .unwrap_or_default();

    let now = chrono::Utc::now().to_rfc3339();
    ImportReport {
        item: CardManifest {
            id: slugify(&name),
            name,
            category: category.into(),
            tags,
            avatar: None,
            version: Some(get_s("character_version")),
            creator: Some(get_s("creator")),
            sections,
            extensions: data.get("extensions").cloned(),
            created_at: now.clone(),
            updated_at: now,
        },
        warnings,
        format: if is_v2 { spec.into() } else { "chara_card_v1".into() },
    }
}

/// Export universal CardManifest back to ST v2 JSON, warning on unmapped custom sections.
pub fn export_st_character_v2(card: &CardManifest) -> (serde_json::Value, Vec<String>) {
    let mut warnings = Vec::new();
    let mut used = Vec::new();
    let mut take_role = |role: &str| -> String {
        for s in &card.sections {
            if !used.contains(&s.id) {
                if s.prompt.as_ref().and_then(|p| p.role.as_deref()) == Some(role) {
                    used.push(s.id.clone());
                    return s.content.clone();
                }
            }
        }
        String::new()
    };

    let description = take_role("description");
    let personality = take_role("personality");
    let scenario = take_role("scenario");
    let first_mes = take_role("greeting");
    let mes_example = take_role("examples");
    let system_prompt = take_role("system_override");
    let post_history_instructions = take_role("post_history");
    let creator_notes = take_role("notes");

    let unmapped: Vec<&CardSection> = card.sections.iter().filter(|s| !used.contains(&s.id)).collect();
    let mut extensions = card
        .extensions
        .clone()
        .unwrap_or_else(|| serde_json::json!({}));
    if !unmapped.is_empty() {
        warnings.push(format!(
            "{} custom section(s) preserved in extensions.pointless_tavern_sections.",
            unmapped.len()
        ));
        if let Some(obj) = extensions.as_object_mut() {
            obj.insert(
                "pointless_tavern_sections".into(),
                serde_json::to_value(&unmapped).unwrap_or_default(),
            );
        }
    }

    (
        serde_json::json!({
            "spec": "chara_card_v2",
            "spec_version": "2.0",
            "data": {
                "name": card.name,
                "description": description,
                "personality": personality,
                "scenario": scenario,
                "first_mes": first_mes,
                "mes_example": mes_example,
                "creator_notes": creator_notes,
                "system_prompt": system_prompt,
                "post_history_instructions": post_history_instructions,
                "tags": card.tags,
                "character_version": card.version.clone().unwrap_or_else(|| "1.0.0".into()),
                "creator": card.creator.clone().unwrap_or_else(|| "Pointless Tavern".into()),
                "extensions": extensions
            }
        }),
        warnings,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn st_v2_roundtrip_warns_on_custom_sections() {
        let raw = serde_json::json!({
            "spec": "chara_card_v2",
            "data": { "name": "Ivo", "description": "Old captain", "tags": ["sea"] }
        });
        let mut rep = import_st_character_v2(&raw, "characters");
        assert_eq!(rep.item.name, "Ivo");
        rep.item.sections.push(CardSection {
            id: "custom_1".into(),
            title: "Radar Widget".into(),
            section_type: "html".into(),
            file: None,
            content: "<div>ok</div>".into(),
            prompt: None,
        });
        let (exported, warnings) = export_st_character_v2(&rep.item);
        assert_eq!(exported["spec"], "chara_card_v2");
        assert!(!warnings.is_empty());
    }
}
