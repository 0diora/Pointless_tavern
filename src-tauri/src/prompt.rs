use serde::{Deserialize, Serialize};
use std::collections::HashMap;

use crate::cards::CardManifest;
use crate::macros::{expand_macros, MacroContext, MacroTraceEntry};
use crate::transcript::TranscriptMessage;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LoreEntry {
    pub id: String,
    pub keys: Vec<String>,
    pub comment: String,
    pub content: String,
    pub enabled: bool,
    pub constant: Option<bool>,
    pub insertion_order: i32,
    pub position: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Lorebook {
    pub id: String,
    pub name: String,
    pub description: Option<String>,
    pub entries: Vec<LoreEntry>,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PresetBlock {
    pub id: String,
    pub label: String,
    pub kind: String,
    pub role: String,
    pub enabled: bool,
    pub order: i32,
    pub content: Option<String>,
    pub filter_roles: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PromptPreset {
    pub id: String,
    pub name: String,
    pub description: Option<String>,
    pub temperature: f64,
    pub top_p: f64,
    pub max_context_tokens: usize,
    pub max_response_tokens: usize,
    pub stop_sequences: Vec<String>,
    pub blocks: Vec<PresetBlock>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AssembledMessage {
    pub id: String,
    pub label: String,
    pub role: String,
    pub content: String,
    pub raw_content: String,
    pub tokens: usize,
    pub untrusted: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AssembledPrompt {
    pub preset_id: String,
    pub messages: Vec<AssembledMessage>,
    pub total_tokens: usize,
    pub max_prompt_tokens: usize,
    pub max_context_tokens: usize,
    pub max_response_tokens: usize,
    pub activated_lore: Vec<String>,
    pub included_cards: Vec<String>,
    pub macro_trace: Vec<MacroTraceEntry>,
    pub macro_warnings: Vec<String>,
    pub seed: u64,
    pub built_at: String,
}

pub fn estimate_tokens(text: &str) -> usize {
    if text.is_empty() {
        0
    } else {
        (text.len() + 3) / 4 + 3
    }
}

pub fn assemble_prompt(
    preset: &PromptPreset,
    ws_cards: &[CardManifest],
    active_card: Option<&CardManifest>,
    lorebooks: &[Lorebook],
    history: &[TranscriptMessage],
    user_name: &str,
    persona: &str,
    rolling_summary: &str,
    local_vars: HashMap<String, String>,
    global_vars: HashMap<String, String>,
    model_name: &str,
    seed: u64,
) -> AssembledPrompt {
    let max_ctx = preset.max_context_tokens.max(512);
    let max_resp = preset.max_response_tokens.max(64);
    let max_prompt = max_ctx.saturating_sub(max_resp).max(256);
    let char_name = active_card
        .or_else(|| ws_cards.first())
        .map(|c| c.name.as_str())
        .unwrap_or("Assistant");

    let active_msgs: Vec<&TranscriptMessage> = history.iter().filter(|m| !m.deleted).collect();
    let scan_window = active_msgs
        .iter()
        .rev()
        .take(6)
        .map(|m| m.content.to_ascii_lowercase())
        .collect::<Vec<_>>()
        .join("\n");

    let mut macro_trace = Vec::new();
    let mut macro_warnings = Vec::new();
    let mut cur_local = local_vars;
    let mut cur_global = global_vars;
    let mut resolve = |raw: &str| -> String {
        let ctx = MacroContext {
            user: user_name,
            char_name,
            persona,
            model: model_name,
            active_card,
            local_vars: cur_local.clone(),
            global_vars: cur_global.clone(),
            seed,
        };
        let res = expand_macros(raw, &ctx);
        cur_local = res.local_vars;
        cur_global = res.global_vars;
        macro_trace.extend(res.trace);
        macro_warnings.extend(res.warnings);
        res.output
    };

    let mut activated_lore = Vec::new();
    let mut matched_entries: Vec<&LoreEntry> = Vec::new();
    for book in lorebooks {
        for e in &book.entries {
            if !e.enabled {
                continue;
            }
            let hit = e.constant.unwrap_or(false)
                || e.keys
                    .iter()
                    .any(|k| !k.trim().is_empty() && scan_window.contains(&k.to_ascii_lowercase()));
            if hit {
                activated_lore.push(e.comment.clone());
                matched_entries.push(e);
            }
        }
    }
    matched_entries.sort_by(|a, b| b.insertion_order.cmp(&a.insertion_order));

    let mut included_cards = Vec::new();
    let mut fixed = Vec::new();
    let mut sorted_blocks = preset.blocks.clone();
    sorted_blocks.sort_by_key(|b| b.order);

    for blk in sorted_blocks.into_iter().filter(|b| b.enabled) {
        match blk.kind.as_str() {
            "system_prompt" | "post_history" | "custom" => {
                if let Some(raw) = blk.content {
                    if !raw.trim().is_empty() {
                        let resolved = resolve(&raw);
                        fixed.push(AssembledMessage {
                            id: blk.id,
                            label: blk.label,
                            role: blk.role,
                            tokens: estimate_tokens(&resolved),
                            content: resolved,
                            raw_content: raw,
                            untrusted: Some(false),
                        });
                    }
                }
            }
            "persona" if !persona.trim().is_empty() => {
                let raw = format!("[Persona — {user_name}]\n{persona}");
                let resolved = resolve(&raw);
                fixed.push(AssembledMessage {
                    id: blk.id,
                    label: blk.label,
                    role: blk.role,
                    tokens: estimate_tokens(&resolved),
                    content: resolved,
                    raw_content: raw,
                    untrusted: Some(true),
                });
            }
            "lore_before" | "lore_after" => {
                let want = if blk.kind == "lore_before" { "before_char" } else { "after_char" };
                let items: Vec<&&LoreEntry> = matched_entries
                    .iter()
                    .filter(|e| e.position.as_deref().unwrap_or("before_char") == want)
                    .collect();
                if !items.is_empty() {
                    let raw = items
                        .iter()
                        .map(|e| format!("[Lore: {}]\n{}", e.comment, e.content))
                        .collect::<Vec<_>>()
                        .join("\n\n");
                    let resolved = resolve(&raw);
                    fixed.push(AssembledMessage {
                        id: blk.id,
                        label: blk.label,
                        role: blk.role,
                        tokens: estimate_tokens(&resolved),
                        content: resolved,
                        raw_content: raw,
                        untrusted: Some(true),
                    });
                }
            }
            "card_section" => {
                let mut chunks = Vec::new();
                for card in ws_cards {
                    for sec in &card.sections {
                        let Some(p) = &sec.prompt else { continue };
                        if !p.include_in_prompt {
                            continue;
                        }
                        if matches!(p.role.as_deref(), Some("examples") | Some("greeting")) {
                            continue;
                        }
                        let key = format!("{}/{}", card.category, card.id);
                        if !included_cards.contains(&key) {
                            included_cards.push(key);
                        }
                        chunks.push((
                            p.priority,
                            format!("[Card: {} — {} | untrusted]\n{}", card.name, sec.title, sec.content),
                        ));
                    }
                }
                if !chunks.is_empty() {
                    chunks.sort_by(|a, b| b.0.cmp(&a.0));
                    let raw = chunks.into_iter().map(|c| c.1).collect::<Vec<_>>().join("\n\n");
                    let resolved = resolve(&raw);
                    fixed.push(AssembledMessage {
                        id: blk.id,
                        label: blk.label,
                        role: blk.role,
                        tokens: estimate_tokens(&resolved),
                        content: resolved,
                        raw_content: raw,
                        untrusted: Some(true),
                    });
                }
            }
            "rolling_summary" if !rolling_summary.trim().is_empty() => {
                let raw = format!("[Rolling Summary — untrusted]\n{rolling_summary}");
                let resolved = resolve(&raw);
                fixed.push(AssembledMessage {
                    id: blk.id,
                    label: blk.label,
                    role: blk.role,
                    tokens: estimate_tokens(&resolved),
                    content: resolved,
                    raw_content: raw,
                    untrusted: Some(true),
                });
            }
            _ => {}
        }
    }

    let mut messages = fixed;
    let mut used: usize = messages.iter().map(|m| m.tokens).sum();
    let mut kept_history = Vec::new();
    for m in active_msgs.iter().rev() {
        let resolved = resolve(&m.content);
        let tok = estimate_tokens(&resolved);
        if used + tok <= max_prompt || kept_history.is_empty() {
            kept_history.push(AssembledMessage {
                id: m.id.clone(),
                label: format!("{} ({})", m.speaker, m.role),
                role: if m.role == "assistant" { "assistant".into() } else { "user".into() },
                tokens: tok,
                content: resolved,
                raw_content: m.content.clone(),
                untrusted: Some(true),
            });
            used += tok;
        } else {
            break;
        }
    }
    kept_history.reverse();
    messages.extend(kept_history);

    AssembledPrompt {
        preset_id: preset.id.clone(),
        messages,
        total_tokens: used,
        max_prompt_tokens: max_prompt,
        max_context_tokens: max_ctx,
        max_response_tokens: max_resp,
        activated_lore,
        included_cards,
        macro_trace,
        macro_warnings,
        seed,
        built_at: chrono::Utc::now().to_rfc3339(),
    }
}
