use crate::state::AppSettings;

/// Enforce explicit opt-in gating for shell and web fetch tools.
/// Roleplay/card/lore text is untrusted input and can never grant permissions.
pub fn assert_tool_allowed(tool_name: &str, settings: &AppSettings) -> Result<(), String> {
    match tool_name {
        "run_shell" if !settings.allow_shell_tool => Err(
            "Blocked: raw shell tool is opt-in only. Enable \"Allow Shell Tool\" in Settings."
                .into(),
        ),
        "fetch_url" if !settings.allow_web_fetch => Err(
            "Blocked: web fetch tool is opt-in only. Enable \"Allow Web Fetch\" in Settings."
                .into(),
        ),
        _ => Ok(()),
    }
}

pub fn make_unified_diff(target: &str, before: Option<&str>, after: Option<&str>) -> String {
    let b: Vec<&str> = before.map(|s| s.lines().collect()).unwrap_or_default();
    let a: Vec<&str> = after.map(|s| s.lines().collect()).unwrap_or_default();
    let mut out = vec![
        format!("--- {}", if before.is_some() { format!("a/{target}") } else { "/dev/null".into() }),
        format!("+++ {}", if after.is_some() { format!("b/{target}") } else { "/dev/null".into() }),
        format!("@@ -{},{} +{},{} @@", if b.is_empty() { 0 } else { 1 }, b.len(), if a.is_empty() { 0 } else { 1 }, a.len()),
    ];
    let max_len = b.len().max(a.len());
    for i in 0..max_len {
        match (b.get(i), a.get(i)) {
            (Some(bl), Some(al)) if bl == al => out.push(format!(" {bl}")),
            (Some(bl), Some(al)) => {
                out.push(format!("-{bl}"));
                out.push(format!("+{al}"));
            }
            (Some(bl), None) => out.push(format!("-{bl}")),
            (None, Some(al)) => out.push(format!("+{al}")),
            (None, None) => {}
        }
    }
    out.join("\n")
}
