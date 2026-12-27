use crate::prompt::AssembledPrompt;
use crate::state::ModelConfig;

/// OpenAI-compatible client (llama-server, Ollama, OpenAI, etc.)
/// plus offline Mock responder for zero-config smoke tests.
pub async fn complete_chat(
    cfg: &ModelConfig,
    char_name: &str,
    user_input: &str,
    prompt: &AssembledPrompt,
    temperature: f64,
    top_p: f64,
) -> Result<String, String> {
    if cfg.mode == "mock" {
        return Ok(format!(
            "{char_name} listens as fog curls past the breakwater lantern. \"You mentioned: {}.\" (Mock LLM · {} / {} tokens · seed {})",
            user_input.trim(),
            prompt.total_tokens,
            prompt.max_prompt_tokens,
            prompt.seed
        ));
    }

    let base = cfg.base_url.trim_end_matches('/');
    let endpoint = if base.ends_with("/v1") {
        format!("{base}/chat/completions")
    } else {
        format!("{base}/v1/chat/completions")
    };

    let msgs: Vec<serde_json::Value> = prompt
        .messages
        .iter()
        .map(|m| serde_json::json!({ "role": m.role, "content": m.content }))
        .collect();

    let body = serde_json::json!({
        "model": cfg.model,
        "temperature": temperature,
        "top_p": top_p,
        "max_tokens": prompt.max_response_tokens,
        "seed": cfg.seed,
        "stream": false,
        "messages": msgs
    });

    let client = reqwest::Client::new();
    let mut req = client.post(&endpoint).json(&body);
    if !cfg.api_key.trim().is_empty() {
        req = req.bearer_auth(cfg.api_key.trim());
    }
    let res = req.send().await.map_err(|e| format!("Request failed: {e}"))?;
    if !res.status().is_success() {
        let txt = res.text().await.unwrap_or_default();
        return Err(format!("Model API error: {txt}"));
    }
    let val: serde_json::Value = res.json().await.map_err(|e| e.to_string())?;
    Ok(val["choices"][0]["message"]["content"]
        .as_str()
        .unwrap_or("")
        .to_string())
}
