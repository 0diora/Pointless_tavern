# Connections — SillyTavern 1.20.1 Parity

Pointless Tavern includes a **clean-room** implementation of every connection method from SillyTavern `1.20.1` (`release` branch, inspected via GitHub API; no AGPL-3.0 source code is copied verbatim).

All **45** adapters live in `server/providers.ts` + `server/llm.ts` and are accessible from the **Connections** modal (plug icon in the top toolbar, `Ctrl/Cmd+K → Open Connections`, or **Settings → All 45 ST Providers & Profiles**).

## Coverage Matrix

### Chat Completion Sources (`CHAT_COMPLETION_SOURCES`, 26)
| Source | Default Base URL | Protocol | Auth Header |
|---|---|---|---|
| `openai` | `https://api.openai.com/v1` | OpenAI Chat SSE | `Bearer` |
| `claude` | `https://api.anthropic.com/v1` | Native Anthropic `/v1/messages` | `x-api-key` + `anthropic-version` |
| `openrouter` | `https://openrouter.ai/api/v1` | OpenAI Chat SSE (+ Referer/X-Title) | `Bearer` |
| `ai21` | `https://api.ai21.com/studio/v1` | OpenAI Chat SSE | `Bearer` |
| `makersuite` | `https://generativelanguage.googleapis.com` | Native Gemini `:streamGenerateContent?alt=sse` | `x-goog-api-key` |
| `vertexai` | `https://us-central1-aiplatform.googleapis.com` | Native Gemini / Vertex publisher endpoint | `Bearer` |
| `mistralai` | `https://api.mistral.ai/v1` | OpenAI Chat SSE | `Bearer` |
| `custom` | `http://127.0.0.1:8080/v1` | OpenAI Chat SSE | `Bearer` (optional) |
| `cohere` | `https://api.cohere.ai/v2` | Native Cohere v2 `/chat` SSE | `Bearer` |
| `perplexity` | `https://api.perplexity.ai` | OpenAI Chat SSE | `Bearer` |
| `groq` | `https://api.groq.com/openai/v1` | OpenAI Chat SSE | `Bearer` |
| `chutes` | `https://llm.chutes.ai/v1` | OpenAI Chat SSE | `Bearer` |
| `electronhub` | `https://api.electronhub.ai/v1` | OpenAI Chat SSE | `Bearer` |
| `nanogpt` | `https://nano-gpt.com/api/v1` (`api.nano-gpt.com` toggle) | OpenAI Chat SSE | `Bearer` |
| `deepseek` | `https://api.deepseek.com/beta` | OpenAI Chat SSE | `Bearer` |
| `aimlapi` | `https://api.aimlapi.com/v1` | OpenAI Chat SSE | `Bearer` |
| `xai` | `https://api.x.ai/v1` (`/language-models`) | OpenAI Chat SSE | `Bearer` |
| `pollinations` | `https://gen.pollinations.ai/v1` (anon toggle) | OpenAI Chat SSE | `Bearer` (optional) |
| `moonshot` | `https://api.moonshot.ai/v1` | OpenAI Chat SSE | `Bearer` |
| `fireworks` | `https://api.fireworks.ai/inference/v1` | OpenAI Chat SSE | `Bearer` |
| `cometapi` | `https://api.cometapi.com/v1` | OpenAI Chat SSE | `Bearer` |
| `azure_openai` | `https://{resource}.openai.azure.com` | Azure OpenAI deployments + `api-version` | `api-key` |
| `zai` | `https://api.z.ai/api/paas/v4` (coding toggle) | OpenAI Chat SSE | `Bearer` |
| `siliconflow` | `https://api.siliconflow.com/v1` (`.cn` toggle) | OpenAI Chat SSE | `Bearer` |
| `minimax` | `https://api.minimax.io/v1` (`minimaxi.com` toggle + `group_id`) | OpenAI Chat SSE | `Bearer` |
| `workers_ai` | `https://api.cloudflare.com/client/v4/accounts/{id}/ai/v1` | OpenAI Chat SSE | `Bearer` |

### Text Completion Backends (`TEXTGEN_TYPES`, 15)
`llamacpp`, `ollama` (native `/api/generate` NDJSON + `/api/tags`), `ooba`, `koboldcpp`, `vllm`, `aphrodite`, `tabby` (`/v1/model/list`), `mancer` (`/oai/v1/*`), `togetherai` (`/api/models?&info`), `infermaticai`, `dreamgen` (`/api/openai/v1/*`), `openrouter`, `featherless`, `huggingface` (TGI `/generate_stream` + `/info`), `generic`.

### Other Native APIs (3 + Mock)
- `kobold_classic` (`/api/v1/generate`, `/api/v1/model`)
- `novelai` (`https://text.novelai.net/ai/generate-stream`, subscription check)
- `horde` (`https://stablehorde.net/api/v2/generate/text/async` submit + poll, anonymous key fallback)
- `mock` (offline deterministic responder)

## Profiles & Secrets
- Saved connection profiles live in `<vault>/connection-profiles.json` (no API keys stored inside profiles).
- API keys live separately in `<vault>/secrets.json` (gitignored, matching SillyTavern `SECRET_KEYS` names such as `api_key_openai`, `api_key_claude`, `api_key_openrouter`, `api_key_makersuite`, etc.) and are always masked when returned to the UI.
- Both `test_connection` and `list_models` run server-side through the backend middleware so browser CORS never blocks provider calls.
