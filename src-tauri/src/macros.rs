use serde::{Deserialize, Serialize};
use std::collections::HashMap;

use crate::cards::CardManifest;

/// Clean-room SillyTavern Macros 2.0 implementation in Rust
/// with deterministic seeded RNG (Mulberry32), resolution trace,
/// universal `{{section::Title}}` lookup, and `>` filter pipes.

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MacroTraceEntry {
    pub step: usize,
    pub raw: String,
    pub name: String,
    pub resolved: String,
    pub depth: usize,
    pub flags: Vec<String>,
    pub warning: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MacroResult {
    pub output: String,
    pub trace: Vec<MacroTraceEntry>,
    pub warnings: Vec<String>,
    pub local_vars: HashMap<String, String>,
    pub global_vars: HashMap<String, String>,
    pub seed: u64,
}

pub struct MacroContext<'a> {
    pub user: &'a str,
    pub char_name: &'a str,
    pub persona: &'a str,
    pub model: &'a str,
    pub active_card: Option<&'a CardManifest>,
    pub local_vars: HashMap<String, String>,
    pub global_vars: HashMap<String, String>,
    pub seed: u64,
}

struct Rng(u32);
impl Rng {
    fn next_f64(&mut self) -> f64 {
        self.0 = self.0.wrapping_add(0x6d2b_79f5);
        let mut t = self.0;
        t = (t ^ (t >> 15)).wrapping_mul(t | 1);
        t ^= t.wrapping_add((t ^ (t >> 7)).wrapping_mul(t | 61));
        ((t ^ (t >> 14)) as f64) / 4_294_967_296.0
    }
}

fn fnv1a(s: &str) -> u32 {
    let mut h: u32 = 0x811c_9dc5;
    for b in s.bytes() {
        h ^= b as u32;
        h = h.wrapping_mul(0x0100_0193);
    }
    h
}

fn find_close(input: &str, open_idx: usize) -> Option<usize> {
    let bytes = input.as_bytes();
    let mut depth = 0usize;
    let mut i = open_idx;
    while i + 1 < bytes.len() {
        if bytes[i] == b'{' && bytes[i + 1] == b'{' {
            depth += 1;
            i += 2;
        } else if bytes[i] == b'}' && bytes[i + 1] == b'}' {
            depth -= 1;
            if depth == 0 {
                return Some(i);
            }
            i += 2;
        } else {
            i += 1;
        }
    }
    None
}

fn split_top_level<'a>(input: &'a str, delim: &str) -> Vec<&'a str> {
    let mut parts = Vec::new();
    let bytes = input.as_bytes();
    let mut depth = 0usize;
    let mut start = 0usize;
    let mut i = 0usize;
    while i < bytes.len() {
        if i + 1 < bytes.len() && bytes[i] == b'{' && bytes[i + 1] == b'{' {
            depth += 1;
            i += 2;
        } else if i + 1 < bytes.len() && bytes[i] == b'}' && bytes[i + 1] == b'}' {
            depth = depth.saturating_sub(1);
            i += 2;
        } else if depth == 0 && input[i..].starts_with(delim) {
            parts.push(&input[start..i]);
            i += delim.len();
            start = i;
        } else {
            i += 1;
        }
    }
    parts.push(&input[start..]);
    parts
}

fn roll_dice(formula_raw: &str, rng: &mut Rng) -> Option<String> {
    let trimmed = formula_raw.trim().to_ascii_lowercase();
    let normalized = if trimmed.chars().all(|c| c.is_ascii_digit()) && !trimmed.is_empty() {
        format!("1d{trimmed}")
    } else {
        trimmed
    };
    let d_pos = normalized.find('d')?;
    let count: u32 = if d_pos == 0 {
        1
    } else {
        normalized[..d_pos].parse().ok()?
    };
    let rest = &normalized[d_pos + 1..];
    let (sides_s, mod_val): (&str, i64) = if let Some(p) = rest.find('+') {
        (&rest[..p], rest[p + 1..].parse().ok()?)
    } else if let Some(m) = rest.find('-') {
        (&rest[..m], -rest[m + 1..].parse::<i64>().ok()?)
    } else {
        (rest, 0)
    };
    let sides: u32 = sides_s.parse().ok()?;
    if count == 0 || count > 100 || sides == 0 || sides > 10_000 {
        return None;
    }
    let mut sum = mod_val;
    for _ in 0..count {
        sum += (rng.next_f64() * sides as f64).floor() as i64 + 1;
    }
    Some(sum.to_string())
}

fn find_section(card: Option<&CardManifest>, role_or_title: &str) -> String {
    let Some(c) = card else { return String::new() };
    let target = role_or_title.trim().to_ascii_lowercase();
    for s in &c.sections {
        if let Some(p) = &s.prompt {
            if p.role.as_deref().map(|r| r.to_ascii_lowercase()) == Some(target.clone()) {
                return s.content.clone();
            }
        }
    }
    for s in &c.sections {
        if s.title.to_ascii_lowercase() == target {
            return s.content.clone();
        }
    }
    String::new()
}

fn apply_filters(mut val: String, filters: &[&str], warnings: &mut Vec<String>) -> String {
    for raw in filters {
        let f = raw.trim();
        let mut iter = f.splitn(2, "::");
        let name = iter.next().unwrap_or("").trim().to_ascii_lowercase();
        let arg = iter.next().unwrap_or("").trim();
        match name.as_str() {
            "upper" | "uppercase" => val = val.to_uppercase(),
            "lower" | "lowercase" => val = val.to_lowercase(),
            "trim" => val = val.trim().to_string(),
            "len" | "length" => val = val.chars().count().to_string(),
            "reverse" => val = val.chars().rev().collect(),
            "truncate" => {
                if let Ok(n) = arg.parse::<usize>() {
                    if val.chars().count() > n {
                        val = val.chars().take(n).collect::<String>() + "…";
                    }
                }
            }
            _ => warnings.push(format!("Unknown filter pipe: {name}")),
        }
    }
    val
}

fn eval_arg(
    args: &[String],
    idx: usize,
    ctx: &MacroContext<'_>,
    local_vars: &mut HashMap<String, String>,
    global_vars: &mut HashMap<String, String>,
    rng: &mut Rng,
    trace: &mut Vec<MacroTraceEntry>,
    warnings: &mut Vec<String>,
    steps: &mut usize,
    depth: usize,
) -> String {
    args.get(idx)
        .map(|a| eval_text(a, ctx, local_vars, global_vars, rng, trace, warnings, steps, depth + 1))
        .unwrap_or_default()
}

fn eval_text(
    input: &str,
    ctx: &MacroContext<'_>,
    local_vars: &mut HashMap<String, String>,
    global_vars: &mut HashMap<String, String>,
    rng: &mut Rng,
    trace: &mut Vec<MacroTraceEntry>,
    warnings: &mut Vec<String>,
    steps: &mut usize,
    depth: usize,
) -> String {
    if !input.contains("{{") || depth > 16 {
        return input.to_string();
    }
    let mut out = String::new();
    let mut cursor = 0usize;
    while cursor < input.len() {
        let Some(rel_open) = input[cursor..].find("{{") else {
            out.push_str(&input[cursor..]);
            break;
        };
        let open = cursor + rel_open;
        out.push_str(&input[cursor..open]);
        let Some(close) = find_close(input, open) else {
            out.push_str(&input[open..]);
            break;
        };
        let raw_expr = &input[open..close + 2];
        let raw_inner = input[open + 2..close].trim();
        if *steps >= 512 {
            warnings.push("Max macro step count reached".into());
            out.push_str(raw_expr);
            cursor = close + 2;
            continue;
        }
        *steps += 1;

        let mut flags = Vec::new();
        let mut body = raw_inner;
        if !body.starts_with("//") {
            let mut idx = 0usize;
            for ch in body.chars() {
                if "!?~>#/".contains(ch) {
                    flags.push(ch.to_string());
                    idx += ch.len_utf8();
                } else {
                    break;
                }
            }
            body = body[idx..].trim();
        }

        let (core, filters): (&str, Vec<&str>) = if flags.iter().any(|f| f == ">") {
            let parts = split_top_level(body, "|");
            (parts[0].trim(), parts[1..].to_vec())
        } else {
            (body, Vec::new())
        };

        // Variable shorthand (.var / $var)
        if core.starts_with('.') || core.starts_with('$') {
            let is_global = core.starts_with('$');
            let rest = &core[1..];
            let store = if is_global { &mut *global_vars } else { &mut *local_vars };
            let resolved = if let Some(name) = rest.strip_suffix("++") {
                let n = name.trim();
                let next = store.get(n).and_then(|v| v.parse::<i64>().ok()).unwrap_or(0) + 1;
                store.insert(n.into(), next.to_string());
                next.to_string()
            } else if let Some(eq) = rest.find('=') {
                let k = rest[..eq].trim();
                let v = rest[eq + 1..].trim();
                store.insert(k.into(), v.into());
                String::new()
            } else {
                store.get(rest.trim()).cloned().unwrap_or_default()
            };
            let final_val = if filters.is_empty() {
                resolved
            } else {
                apply_filters(resolved, &filters, warnings)
            };
            trace.push(MacroTraceEntry {
                step: *steps,
                raw: raw_expr.into(),
                name: core.into(),
                resolved: final_val.clone(),
                depth,
                flags,
                warning: None,
            });
            out.push_str(&final_val);
            cursor = close + 2;
            continue;
        }

        let (name, args): (String, Vec<String>) = if let Some(cmt) = core.strip_prefix("//") {
            ("//".into(), vec![cmt.into()])
        } else if core.contains("::") {
            let parts = split_top_level(core, "::");
            (
                parts[0].trim().to_ascii_lowercase(),
                parts[1..].iter().map(|s| s.to_string()).collect(),
            )
        } else if let Some(sp) = core.find(|c: char| c.is_whitespace()) {
            (
                core[..sp].trim().to_ascii_lowercase(),
                vec![core[sp..].trim().to_string()],
            )
        } else {
            (core.trim().to_ascii_lowercase(), Vec::new())
        };

        let resolved = match name.as_str() {
            "//" | "comment" | "noop" => String::new(),
            "user" => ctx.user.to_string(),
            "char" => ctx.char_name.to_string(),
            "persona" => ctx.persona.to_string(),
            "model" => ctx.model.to_string(),
            "chardescription" | "description" => find_section(ctx.active_card, "description"),
            "charpersonality" | "personality" => find_section(ctx.active_card, "personality"),
            "charscenario" | "scenario" => find_section(ctx.active_card, "scenario"),
            "section" => {
                let title = eval_arg(&args, 0, ctx, local_vars, global_vars, rng, trace, warnings, steps, depth);
                find_section(ctx.active_card, &title)
            }
            "space" => {
                let n = eval_arg(&args, 0, ctx, local_vars, global_vars, rng, trace, warnings, steps, depth);
                " ".repeat(n.parse::<usize>().unwrap_or(1).clamp(1, 64))
            }
            "newline" => {
                let n = eval_arg(&args, 0, ctx, local_vars, global_vars, rng, trace, warnings, steps, depth);
                "\n".repeat(n.parse::<usize>().unwrap_or(1).clamp(1, 16))
            }
            "reverse" => {
                let s = eval_arg(&args, 0, ctx, local_vars, global_vars, rng, trace, warnings, steps, depth);
                s.chars().rev().collect()
            }
            "isodate" => chrono::Local::now().format("%Y-%m-%d").to_string(),
            "isotime" => chrono::Local::now().format("%H:%M").to_string(),
            "roll" => {
                let f = eval_arg(&args, 0, ctx, local_vars, global_vars, rng, trace, warnings, steps, depth);
                roll_dice(if f.is_empty() { "1d6" } else { &f }, rng).unwrap_or_default()
            }
            "random" => {
                let items: Vec<String> = if args.len() > 1 {
                    (0..args.len())
                        .map(|i| eval_arg(&args, i, ctx, local_vars, global_vars, rng, trace, warnings, steps, depth).trim().to_string())
                        .filter(|s| !s.is_empty())
                        .collect()
                } else {
                    eval_arg(&args, 0, ctx, local_vars, global_vars, rng, trace, warnings, steps, depth)
                        .split(',')
                        .map(|s| s.trim().to_string())
                        .filter(|s| !s.is_empty())
                        .collect()
                };
                if items.is_empty() {
                    String::new()
                } else {
                    items[(rng.next_f64() * items.len() as f64).floor() as usize].clone()
                }
            }
            "pick" => {
                let items: Vec<String> = if args.len() > 1 {
                    (0..args.len())
                        .map(|i| eval_arg(&args, i, ctx, local_vars, global_vars, rng, trace, warnings, steps, depth).trim().to_string())
                        .filter(|s| !s.is_empty())
                        .collect()
                } else {
                    eval_arg(&args, 0, ctx, local_vars, global_vars, rng, trace, warnings, steps, depth)
                        .split(',')
                        .map(|s| s.trim().to_string())
                        .filter(|s| !s.is_empty())
                        .collect()
                };
                if items.is_empty() {
                    String::new()
                } else {
                    let mut pr = Rng((ctx.seed as u32) ^ fnv1a(raw_expr));
                    items[(pr.next_f64() * items.len() as f64).floor() as usize].clone()
                }
            }
            "setvar" => {
                let k = eval_arg(&args, 0, ctx, local_vars, global_vars, rng, trace, warnings, steps, depth).trim().to_string();
                let v = eval_arg(&args, 1, ctx, local_vars, global_vars, rng, trace, warnings, steps, depth);
                local_vars.insert(k, v.trim().to_string());
                String::new()
            }
            "getvar" => {
                let k = eval_arg(&args, 0, ctx, local_vars, global_vars, rng, trace, warnings, steps, depth);
                local_vars.get(k.trim()).cloned().unwrap_or_default()
            }
            "setglobalvar" => {
                let k = eval_arg(&args, 0, ctx, local_vars, global_vars, rng, trace, warnings, steps, depth).trim().to_string();
                let v = eval_arg(&args, 1, ctx, local_vars, global_vars, rng, trace, warnings, steps, depth);
                global_vars.insert(k, v.trim().to_string());
                String::new()
            }
            "getglobalvar" => {
                let k = eval_arg(&args, 0, ctx, local_vars, global_vars, rng, trace, warnings, steps, depth);
                global_vars.get(k.trim()).cloned().unwrap_or_default()
            }
            "incvar" => {
                let k = eval_arg(&args, 0, ctx, local_vars, global_vars, rng, trace, warnings, steps, depth).trim().to_string();
                let next = local_vars.get(&k).and_then(|v| v.parse::<i64>().ok()).unwrap_or(0) + 1;
                local_vars.insert(k, next.to_string());
                next.to_string()
            }
            "decvar" => {
                let k = eval_arg(&args, 0, ctx, local_vars, global_vars, rng, trace, warnings, steps, depth).trim().to_string();
                let next = local_vars.get(&k).and_then(|v| v.parse::<i64>().ok()).unwrap_or(0) - 1;
                local_vars.insert(k, next.to_string());
                next.to_string()
            }
            "hasvar" | "varexists" => {
                let k = eval_arg(&args, 0, ctx, local_vars, global_vars, rng, trace, warnings, steps, depth);
                if local_vars.contains_key(k.trim()) { "true" } else { "false" }.into()
            }
            "deletevar" | "flushvar" => {
                let k = eval_arg(&args, 0, ctx, local_vars, global_vars, rng, trace, warnings, steps, depth);
                local_vars.remove(k.trim());
                String::new()
            }
            _ => {
                warnings.push(format!("Unknown macro: {raw_expr}"));
                raw_expr.to_string()
            }
        };

        let final_val = if filters.is_empty() || resolved == raw_expr {
            resolved
        } else {
            apply_filters(resolved, &filters, warnings)
        };
        trace.push(MacroTraceEntry {
            step: *steps,
            raw: raw_expr.into(),
            name,
            resolved: final_val.clone(),
            depth,
            flags,
            warning: None,
        });
        out.push_str(&final_val);
        cursor = close + 2;
    }
    out
}

pub fn expand_macros(template: &str, ctx: &MacroContext<'_>) -> MacroResult {
    let mut local_vars = ctx.local_vars.clone();
    let mut global_vars = ctx.global_vars.clone();
    let mut rng = Rng(ctx.seed as u32);
    let mut trace = Vec::new();
    let mut warnings = Vec::new();
    let mut steps = 0usize;
    let output = eval_text(
        template,
        ctx,
        &mut local_vars,
        &mut global_vars,
        &mut rng,
        &mut trace,
        &mut warnings,
        &mut steps,
        0,
    );
    MacroResult {
        output,
        trace,
        warnings,
        local_vars,
        global_vars,
        seed: ctx.seed,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn expands_deterministic_macros_and_vars() {
        let ctx = MacroContext {
            user: "Rowan",
            char_name: "Mara",
            persona: "",
            model: "mock",
            active_card: None,
            local_vars: HashMap::new(),
            global_vars: HashMap::new(),
            seed: 42,
        };
        let a = expand_macros("{{char}}->{{user}} {{setvar::x::3}}{{incvar::x}} {{roll::2d6}}", &ctx);
        let b = expand_macros("{{char}}->{{user}} {{setvar::x::3}}{{incvar::x}} {{roll::2d6}}", &ctx);
        assert_eq!(a.output, b.output);
        assert!(a.output.starts_with("Mara->Rowan 4 "));
    }
}
