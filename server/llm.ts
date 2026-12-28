import type {
  AssembledPrompt,
  ConnectionTestResult,
  ModelConfig,
  ProviderSpec,
} from '../src/types/domain.ts';
import {
  NOVELAI_MODELS,
  resolveEffectiveProvider,
  trimV1,
} from './providers.ts';

/**
 * Clean-room multi-provider connection engine implementing SillyTavern 1.20.1
 * connection protocols (26 Chat Completion sources, 15 Text Completion backends,
 * KoboldAI Classic, NovelAI, AI Horde, and built-in Mock responder).
 */

const DEFAULT_TIMEOUT_MS = 90_000;
const HORDE_ANON_KEY = '0000000000';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseJsonObject(raw?: string): Record<string, unknown> {
  if (!raw?.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function parseStringRecord(raw?: string): Record<string, string> {
  const obj = parseJsonObject(raw);
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
      out[k] = String(v);
    }
  }
  return out;
}

function normalizeLocalhost(url: string): string {
  return url.replace('://localhost', '://127.0.0.1');
}

export interface ResolvedConnection {
  provider: ProviderSpec;
  baseUrl: string;
  apiKey: string;
  headers: Record<string, string>;
  extraBody: Record<string, unknown>;
  timeoutMs: number;
  chatUrl: string;
  modelsUrl: string | null;
}

/**
 * Resolve effective base URL, auth headers, extra body params, and endpoints
 * from a ModelConfig + vault secrets map. Exported for unit tests.
 */
export function resolveConnection(
  config: ModelConfig,
  secrets: Record<string, string> = {},
): ResolvedConnection {
  const provider = resolveEffectiveProvider(config);
  const extras = config.extras ?? {};
  const proxyUrl = provider.supports_reverse_proxy ? extras.reverse_proxy?.trim() : '';

  let rawBase =
    proxyUrl ||
    extras.region_variant?.trim() ||
    config.base_url?.trim() ||
    provider.default_base_url;

  if (provider.source === 'azure_openai') {
    rawBase = extras.azure_base_url?.trim() || rawBase;
  } else if (provider.source === 'workers_ai') {
    const accountId = extras.workers_ai_account_id?.trim() ?? '';
    rawBase = rawBase.replace(/\/+$/, '');
    if (accountId && !rawBase.includes('/ai/v1')) {
      rawBase = `${rawBase}/${encodeURIComponent(accountId)}/ai/v1`;
    }
  }

  const baseUrl = normalizeLocalhost(rawBase.replace(/\/+$/, ''));

  // Key precedence: proxy_password (when reverse proxy active) > inline config.api_key > vault secret
  const secretKeyVal = provider.secret_key ? secrets[provider.secret_key] : '';
  const apiKey = (
    (proxyUrl ? extras.proxy_password : '') ||
    config.api_key ||
    secretKeyVal ||
    ''
  ).trim();

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };

  if (provider.source === 'openrouter') {
    headers['HTTP-Referer'] = 'https://pointless-tavern.local';
    headers['X-Title'] = 'Pointless Tavern';
  }
  if (provider.source === 'aimlapi') {
    headers['HTTP-Referer'] = 'https://pointless-tavern.local';
    headers['X-Title'] = 'Pointless Tavern';
  }

  if (apiKey) {
    switch (provider.auth_header) {
      case 'x-api-key':
        headers['x-api-key'] = apiKey;
        break;
      case 'x-goog-api-key':
        headers['x-goog-api-key'] = apiKey;
        break;
      case 'api-key':
        headers['api-key'] = apiKey;
        break;
      case 'bearer':
        headers.Authorization = `Bearer ${apiKey}`;
        break;
      case 'none':
        break;
      default:
        headers.Authorization = `Bearer ${apiKey}`;
    }
  }

  if (provider.protocol === 'anthropic') {
    headers['anthropic-version'] = '2023-06-01';
  }
  if (provider.protocol === 'horde') {
    headers.apikey = apiKey || HORDE_ANON_KEY;
    headers['Client-Agent'] = 'PointlessTavern:0.1.0:local';
  }

  // User-supplied custom headers override defaults cleanly
  Object.assign(headers, parseStringRecord(extras.custom_headers_json));

  const extraBody = parseJsonObject(extras.custom_body_json);
  const timeoutMs = Math.max(3_000, Math.min(600_000, config.timeout_ms ?? DEFAULT_TIMEOUT_MS));

  // Build generation endpoint URL
  let chatUrl = baseUrl;
  switch (provider.protocol) {
    case 'mock':
      chatUrl = 'mock://local';
      break;
    case 'anthropic':
      chatUrl = baseUrl.endsWith('/messages') ? baseUrl : `${baseUrl}/messages`;
      break;
    case 'google_gemini': {
      const model = encodeURIComponent(config.model || provider.default_model || 'gemini-2.5-flash');
      const action = config.stream ? 'streamGenerateContent?alt=sse' : 'generateContent';
      if (provider.source === 'vertexai' && extras.vertexai_project_id?.trim()) {
        const region = extras.vertexai_region?.trim() || 'us-central1';
        const host = `https://${region}-aiplatform.googleapis.com`;
        chatUrl = `${host}/v1/projects/${encodeURIComponent(extras.vertexai_project_id.trim())}/locations/${encodeURIComponent(region)}/publishers/google/models/${model}:${action}`;
      } else {
        chatUrl = `${baseUrl}/v1beta/models/${model}:${action}`;
      }
      break;
    }
    case 'cohere_v2':
      chatUrl = baseUrl.endsWith('/chat') ? baseUrl : `${baseUrl}/chat`;
      break;
    case 'openai_text': {
      const root = trimV1(baseUrl);
      if (provider.source === 'mancer') chatUrl = `${root}/oai/v1/completions`;
      else if (provider.source === 'dreamgen') chatUrl = `${root}/api/openai/v1/completions`;
      else if (provider.source === 'featherless') chatUrl = `${baseUrl}/completions`;
      else chatUrl = `${root}/v1/completions`;
      break;
    }
    case 'ollama_native':
      chatUrl = `${trimV1(baseUrl)}/api/generate`;
      break;
    case 'huggingface_tgi':
      chatUrl = config.stream ? `${baseUrl}/generate_stream` : `${baseUrl}/generate`;
      break;
    case 'kobold_classic':
      chatUrl = `${baseUrl}/api/v1/generate`;
      break;
    case 'novelai':
      chatUrl = config.stream ? `${baseUrl}/ai/generate-stream` : `${baseUrl}/ai/generate`;
      break;
    case 'horde':
      chatUrl = `${baseUrl}/generate/text/async`;
      break;
    case 'openai_chat':
    default: {
      if (provider.source === 'azure_openai') {
        const dep = encodeURIComponent(extras.azure_deployment_name?.trim() || config.model || 'deployment');
        const ver = encodeURIComponent(extras.azure_api_version?.trim() || '2024-10-21');
        chatUrl = `${baseUrl}/openai/deployments/${dep}/chat/completions?api-version=${ver}`;
      } else if (provider.source === 'perplexity') {
        chatUrl = `${baseUrl}/chat/completions`;
      } else {
        chatUrl = baseUrl.endsWith('/chat/completions')
          ? baseUrl
          : baseUrl.endsWith('/v1') || baseUrl.endsWith('/v4') || baseUrl.endsWith('/beta')
            ? `${baseUrl}/chat/completions`
            : `${baseUrl}/v1/chat/completions`;
      }
      break;
    }
  }

  // Build model discovery endpoint URL
  let modelsUrl: string | null = null;
  if (provider.models_path) {
    if (/^https?:\/\//i.test(provider.models_path) && !proxyUrl) {
      modelsUrl = provider.models_path;
    } else if (provider.protocol === 'openai_text' || provider.protocol === 'ollama_native' || provider.protocol === 'kobold_classic') {
      modelsUrl = provider.source === 'featherless'
        ? `${baseUrl}/models`
        : `${trimV1(baseUrl)}${provider.models_path.startsWith('/') ? '' : '/'}${provider.models_path}`;
    } else if (provider.protocol === 'google_gemini') {
      modelsUrl = `${baseUrl}/v1beta/models`;
    } else if (provider.source === 'cohere') {
      modelsUrl = proxyUrl ? `${baseUrl.replace(/\/v2$/, '/v1')}/models` : provider.models_path;
    } else {
      const pathPart = /^https?:\/\//i.test(provider.models_path)
        ? '/models'
        : provider.models_path;
      modelsUrl = `${baseUrl}${pathPart.startsWith('/') ? '' : '/'}${pathPart}`;
    }
  } else if (provider.source === 'workers_ai' && extras.workers_ai_account_id?.trim()) {
    modelsUrl = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(extras.workers_ai_account_id.trim())}/ai/models/search`;
  }

  return { provider, baseUrl, apiKey, headers, extraBody, timeoutMs, chatUrl, modelsUrl };
}

function withTimeout(timeoutMs: number): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`Request timed out after ${Math.round(timeoutMs / 1000)}s`)), timeoutMs);
  return { signal: controller.signal, cleanup: () => clearTimeout(timer) };
}

async function readSseLines(
  res: Response,
  onData: (data: string, eventName: string) => boolean | void,
): Promise<void> {
  if (!res.body) return;
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let currentEvent = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const raw of lines) {
        const line = raw.trim();
        if (!line) {
          currentEvent = '';
          continue;
        }
        if (line.startsWith('event:')) {
          currentEvent = line.slice(6).trim();
          continue;
        }
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (onData(data, currentEvent) === false) return;
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

function promptToPlainText(prompt: AssembledPrompt): string {
  return prompt.messages
    .map((m) => (m.role === 'system' ? `${m.content}` : `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}`))
    .join('\n\n') + '\n\nAssistant:';
}

export async function streamMockRpResponse(
  charName: string,
  userPrompt: string,
  prompt: AssembledPrompt,
  onToken: (t: string) => void,
): Promise<string> {
  const lower = userPrompt.toLowerCase();
  let reply: string;

  if (lower.includes('buoy') || lower.includes('bell') || lower.includes('chain')) {
    reply = `${charName} leans closer to the fogged window, one gloved finger tracing the chalked soundings on the sill.\n\n"The East Chain buoy doesn't lie, even when the Guild clerks do. If it tolled twice on slack water, whatever came through rode beneath the lantern line. Grab the sealed oil lamp—if we walk the breakwater before the tide turns, we can inspect the anchor shackle ourselves."`;
  } else if (lower.includes('map') || lower.includes('compass') || lower.includes('needle')) {
    reply = `"Twelve degrees east puts the pull straight over the drowned quarry off the old foundry," ${charName} says, flipping a dry page of the ledger to compare last winter's notes.\n\nShe slides a stub of red grease pencil beside your compass. "Mark the bearing before it drifts again. Someone anchored something heavy out there—or something iron just woke up."`;
  } else if (lower.includes('hello') || lower.includes('hi') || lower.includes('status')) {
    reply = `${charName} nods once, pouring a fresh inch of dark chicory tea into the tin mug. "Still raining, still foggy, and still one trawler short. Active lore hits in context: ${prompt.activated_lore.length ? prompt.activated_lore.join(', ') : 'none'}. Where do you want to start?"`;
  } else {
    const excerpt = userPrompt.trim().slice(0, 72);
    reply = `${charName} listens quietly while the breakwater lantern ticks in its brass housing. Outside, brine fog curls over the mooring posts.\n\n"You said *${excerpt || 'nothing much'}*," she replies, dry as drift-timber. "Fair enough. In Iron Harbor, I trust ink, iron chains, and sealed flame—in that order. What's your next move?"\n\n*(Mock LLM · ${prompt.total_tokens}/${prompt.max_prompt_tokens} prompt tokens · seed ${prompt.seed})*`;
  }

  const tokens = reply.match(/\S+\s*|\n+/g) ?? [reply];
  for (const tok of tokens) {
    onToken(tok);
    await sleep(16);
  }
  return reply;
}

/**
 * Main streaming generation dispatcher across all ST 1.20.1 protocols.
 */
export async function streamProviderCompletion(
  config: ModelConfig,
  secrets: Record<string, string>,
  prompt: AssembledPrompt,
  temperature: number,
  topP: number,
  onToken: (t: string) => void,
  stopSequences: string[] = [],
): Promise<string> {
  const conn = resolveConnection(config, secrets);
  const model = config.model || conn.provider.default_model || 'local-model';
  const { signal, cleanup } = withTimeout(conn.timeoutMs);

  try {
    switch (conn.provider.protocol) {
      case 'mock':
        return await streamMockRpResponse('Assistant', prompt.messages.at(-1)?.content ?? '', prompt, onToken);

      case 'anthropic': {
        const systemParts = prompt.messages.filter((m) => m.role === 'system').map((m) => m.content);
        const nonSys = prompt.messages
          .filter((m) => m.role !== 'system')
          .map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content }));
        const body: Record<string, unknown> = {
          model,
          max_tokens: prompt.max_response_tokens,
          temperature,
          top_p: topP,
          stream: config.stream,
          messages: nonSys.length ? nonSys : [{ role: 'user', content: 'Continue.' }],
          ...(systemParts.length ? { system: systemParts.join('\n\n') } : {}),
          ...(stopSequences.length ? { stop_sequences: stopSequences } : {}),
          ...conn.extraBody,
        };
        const res = await fetch(conn.chatUrl, { method: 'POST', headers: conn.headers, body: JSON.stringify(body), signal });
        if (!res.ok) throw new Error(`Anthropic API ${res.status}: ${await res.text().catch(() => res.statusText)}`);
        if (!config.stream) {
          const data = (await res.json()) as { content?: Array<{ type?: string; text?: string }> };
          const text = (data.content ?? []).filter((c) => c.type === 'text').map((c) => c.text ?? '').join('');
          onToken(text);
          return text;
        }
        let full = '';
        await readSseLines(res, (data) => {
          try {
            const ev = JSON.parse(data) as { type?: string; delta?: { type?: string; text?: string } };
            if (ev.type === 'content_block_delta' && ev.delta?.text) {
              full += ev.delta.text;
              onToken(ev.delta.text);
            }
          } catch { /* ignore keepalive */ }
        });
        return full;
      }

      case 'google_gemini': {
        const systemText = prompt.messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
        const contents = prompt.messages
          .filter((m) => m.role !== 'system')
          .map((m) => ({
            role: m.role === 'assistant' ? 'model' : 'user',
            parts: [{ text: m.content }],
          }));
        const body: Record<string, unknown> = {
          contents: contents.length ? contents : [{ role: 'user', parts: [{ text: 'Continue.' }] }],
          generationConfig: {
            temperature,
            topP,
            maxOutputTokens: prompt.max_response_tokens,
            ...(stopSequences.length ? { stopSequences } : {}),
          },
          ...(systemText ? { systemInstruction: { parts: [{ text: systemText }] } } : {}),
          ...conn.extraBody,
        };
        const res = await fetch(conn.chatUrl, { method: 'POST', headers: conn.headers, body: JSON.stringify(body), signal });
        if (!res.ok) throw new Error(`Gemini API ${res.status}: ${await res.text().catch(() => res.statusText)}`);
        const extract = (obj: { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> }) =>
          (obj.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('');
        if (!config.stream) {
          const text = extract(await res.json());
          onToken(text);
          return text;
        }
        let full = '';
        await readSseLines(res, (data) => {
          try {
            const chunk = extract(JSON.parse(data));
            if (chunk) {
              full += chunk;
              onToken(chunk);
            }
          } catch { /* ignore */ }
        });
        return full;
      }

      case 'cohere_v2': {
        const body: Record<string, unknown> = {
          model,
          messages: prompt.messages.map((m) => ({ role: m.role, content: m.content })),
          temperature,
          p: topP,
          max_tokens: prompt.max_response_tokens,
          stream: config.stream,
          ...conn.extraBody,
        };
        const res = await fetch(conn.chatUrl, { method: 'POST', headers: conn.headers, body: JSON.stringify(body), signal });
        if (!res.ok) throw new Error(`Cohere API ${res.status}: ${await res.text().catch(() => res.statusText)}`);
        if (!config.stream) {
          const data = (await res.json()) as { message?: { content?: Array<{ text?: string }> } };
          const text = (data.message?.content ?? []).map((c) => c.text ?? '').join('');
          onToken(text);
          return text;
        }
        let full = '';
        await readSseLines(res, (data) => {
          try {
            const ev = JSON.parse(data) as { type?: string; delta?: { message?: { content?: { text?: string } } } };
            const chunk = ev.delta?.message?.content?.text ?? '';
            if (chunk) {
              full += chunk;
              onToken(chunk);
            }
          } catch { /* ignore */ }
        });
        return full;
      }

      case 'ollama_native': {
        const body: Record<string, unknown> = {
          model,
          prompt: promptToPlainText(prompt),
          stream: config.stream,
          options: {
            temperature,
            top_p: topP,
            num_predict: prompt.max_response_tokens,
            seed: config.seed,
            ...(stopSequences.length ? { stop: stopSequences } : {}),
          },
          ...conn.extraBody,
        };
        const res = await fetch(conn.chatUrl, { method: 'POST', headers: conn.headers, body: JSON.stringify(body), signal });
        if (!res.ok) throw new Error(`Ollama API ${res.status}: ${await res.text().catch(() => res.statusText)}`);
        if (!config.stream || !res.body) {
          const data = (await res.json()) as { response?: string };
          const text = data.response ?? '';
          onToken(text);
          return text;
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let full = '';
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split(/\r?\n/);
            buffer = lines.pop() ?? '';
            for (const line of lines) {
              if (!line.trim()) continue;
              try {
                const parsed = JSON.parse(line) as { response?: string; done?: boolean };
                if (parsed.response) {
                  full += parsed.response;
                  onToken(parsed.response);
                }
                if (parsed.done) return full;
              } catch { /* ignore partial */ }
            }
          }
        } finally {
          await reader.cancel().catch(() => {});
        }
        return full;
      }

      case 'openai_text': {
        const body: Record<string, unknown> = {
          model,
          prompt: promptToPlainText(prompt),
          temperature,
          top_p: topP,
          max_tokens: prompt.max_response_tokens,
          seed: config.seed,
          stream: config.stream,
          ...(stopSequences.length ? { stop: stopSequences } : {}),
          ...conn.extraBody,
        };
        const res = await fetch(conn.chatUrl, { method: 'POST', headers: conn.headers, body: JSON.stringify(body), signal });
        if (!res.ok) throw new Error(`Text API ${res.status}: ${await res.text().catch(() => res.statusText)}`);
        if (!config.stream || !res.body) {
          const data = (await res.json()) as { choices?: Array<{ text?: string }> };
          const text = data.choices?.[0]?.text ?? '';
          onToken(text);
          return text;
        }
        let full = '';
        await readSseLines(res, (data) => {
          if (data === '[DONE]') return false;
          try {
            const parsed = JSON.parse(data) as { choices?: Array<{ text?: string }> };
            const chunk = parsed.choices?.[0]?.text ?? '';
            if (chunk) {
              full += chunk;
              onToken(chunk);
            }
          } catch { /* ignore */ }
        });
        return full;
      }

      case 'huggingface_tgi': {
        const body: Record<string, unknown> = {
          inputs: promptToPlainText(prompt),
          parameters: {
            max_new_tokens: prompt.max_response_tokens,
            temperature: Math.max(0.01, temperature),
            top_p: topP,
            return_full_text: false,
            ...(stopSequences.length ? { stop: stopSequences } : {}),
          },
          ...conn.extraBody,
        };
        const res = await fetch(conn.chatUrl, { method: 'POST', headers: conn.headers, body: JSON.stringify(body), signal });
        if (!res.ok) throw new Error(`HuggingFace TGI ${res.status}: ${await res.text().catch(() => res.statusText)}`);
        if (!config.stream) {
          const data = (await res.json()) as { generated_text?: string } | Array<{ generated_text?: string }>;
          const text = Array.isArray(data) ? data[0]?.generated_text ?? '' : data.generated_text ?? '';
          onToken(text);
          return text;
        }
        let full = '';
        await readSseLines(res, (data) => {
          try {
            const ev = JSON.parse(data) as { token?: { text?: string } };
            const chunk = ev.token?.text ?? '';
            if (chunk) {
              full += chunk;
              onToken(chunk);
            }
          } catch { /* ignore */ }
        });
        return full;
      }

      case 'kobold_classic': {
        const body: Record<string, unknown> = {
          prompt: promptToPlainText(prompt),
          max_length: prompt.max_response_tokens,
          temperature,
          top_p: topP,
          stop_sequence: stopSequences,
          ...conn.extraBody,
        };
        const res = await fetch(conn.chatUrl, { method: 'POST', headers: conn.headers, body: JSON.stringify(body), signal });
        if (!res.ok) throw new Error(`KoboldAI API ${res.status}: ${await res.text().catch(() => res.statusText)}`);
        const data = (await res.json()) as { results?: Array<{ text?: string }> };
        const text = data.results?.[0]?.text ?? '';
        onToken(text);
        return text;
      }

      case 'novelai': {
        const body: Record<string, unknown> = {
          input: promptToPlainText(prompt),
          model,
          parameters: {
            use_string: true,
            temperature,
            top_p: topP,
            max_length: Math.min(2048, prompt.max_response_tokens),
            prefix: 'vanilla',
          },
          ...conn.extraBody,
        };
        const res = await fetch(conn.chatUrl, { method: 'POST', headers: conn.headers, body: JSON.stringify(body), signal });
        if (!res.ok) throw new Error(`NovelAI API ${res.status}: ${await res.text().catch(() => res.statusText)}`);
        if (!config.stream) {
          const data = (await res.json()) as { output?: string };
          const text = data.output ?? '';
          onToken(text);
          return text;
        }
        let full = '';
        await readSseLines(res, (data) => {
          try {
            const ev = JSON.parse(data) as { token?: string };
            if (ev.token) {
              full += ev.token;
              onToken(ev.token);
            }
          } catch { /* ignore */ }
        });
        return full;
      }

      case 'horde': {
        const body: Record<string, unknown> = {
          prompt: promptToPlainText(prompt),
          params: {
            max_length: Math.min(512, prompt.max_response_tokens),
            max_context_length: Math.min(4096, prompt.max_context_tokens),
            temperature,
            top_p: topP,
            ...(stopSequences.length ? { stop_sequence: stopSequences } : {}),
          },
          ...(config.model ? { models: [config.model] } : {}),
          ...conn.extraBody,
        };
        const submit = await fetch(conn.chatUrl, { method: 'POST', headers: conn.headers, body: JSON.stringify(body), signal });
        if (!submit.ok) throw new Error(`AI Horde submit ${submit.status}: ${await submit.text().catch(() => submit.statusText)}`);
        const { id } = (await submit.json()) as { id?: string };
        if (!id) throw new Error('AI Horde did not return a task id');

        const statusUrl = `${conn.baseUrl}/generate/text/status/${encodeURIComponent(id)}`;
        for (let attempt = 0; attempt < 45; attempt++) {
          await sleep(2000);
          const poll = await fetch(statusUrl, { headers: conn.headers, signal });
          if (!poll.ok) continue;
          const st = (await poll.json()) as { done?: boolean; faulted?: boolean; generations?: Array<{ text?: string }> };
          if (st.faulted) throw new Error('AI Horde generation faulted');
          if (st.done) {
            const text = st.generations?.[0]?.text ?? '';
            onToken(text);
            return text;
          }
        }
        throw new Error('AI Horde job timed out waiting for worker');
      }

      case 'openai_chat':
      default: {
        const body: Record<string, unknown> = {
          model,
          temperature,
          top_p: topP,
          max_tokens: prompt.max_response_tokens,
          seed: config.seed,
          stream: config.stream,
          messages: prompt.messages.map((m) => ({ role: m.role, content: m.content })),
          ...(stopSequences.length ? { stop: stopSequences } : {}),
          ...(conn.provider.source === 'minimax' && config.extras?.minimax_group_id
            ? { group_id: config.extras.minimax_group_id }
            : {}),
          ...conn.extraBody,
        };
        const res = await fetch(conn.chatUrl, { method: 'POST', headers: conn.headers, body: JSON.stringify(body), signal });
        if (!res.ok) throw new Error(`Model API ${res.status}: ${await res.text().catch(() => res.statusText)}`);
        if (!config.stream || !res.body) {
          const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
          const text = data.choices?.[0]?.message?.content ?? '';
          onToken(text);
          return text;
        }
        let full = '';
        await readSseLines(res, (data) => {
          if (data === '[DONE]') return false;
          try {
            const parsed = JSON.parse(data) as {
              choices?: Array<{ delta?: { content?: string }; text?: string }>;
            };
            const chunk = parsed.choices?.[0]?.delta?.content ?? parsed.choices?.[0]?.text ?? '';
            if (chunk) {
              full += chunk;
              onToken(chunk);
            }
          } catch { /* ignore partial keepalives */ }
        });
        return full;
      }
    }
  } finally {
    cleanup();
  }
}

/** Backwards-compatible wrapper for OpenAI-compatible callers. */
export async function streamOpenAiCompatible(
  config: ModelConfig,
  prompt: AssembledPrompt,
  temperature: number,
  topP: number,
  onToken: (t: string) => void,
): Promise<string> {
  return streamProviderCompletion(config, {}, prompt, temperature, topP, onToken);
}

export interface ToolCallRequest {
  name: string;
  arguments: string;
}

export interface ToolCompletion {
  content: string;
  tool_calls: ToolCallRequest[];
}

/**
 * Non-streaming completion with OpenAI-style `tools`. Tool calls come back as data;
 * nothing here executes them. Only OpenAI-compatible chat protocols can take tools.
 */
export async function completeWithTools(
  config: ModelConfig,
  secrets: Record<string, string>,
  messages: { role: 'system' | 'user' | 'assistant'; content: string }[],
  tools: unknown[],
  maxTokens = 800,
): Promise<ToolCompletion> {
  const conn = resolveConnection(config, secrets);
  if (conn.provider.protocol === 'mock') {
    return { content: '[Mock] Tools are declared, but the mock model makes no tool calls.', tool_calls: [] };
  }
  if (conn.provider.protocol !== 'openai_chat') {
    throw new Error(`Tools need an OpenAI-compatible chat provider; "${conn.provider.name}" does not take tools yet.`);
  }
  const model = config.model || conn.provider.default_model || 'local-model';
  const { signal, cleanup } = withTimeout(conn.timeoutMs);
  try {
    const body = {
      model,
      messages,
      tools,
      max_tokens: maxTokens,
      temperature: 1.0,
      top_p: 0.95,
      stream: false,
      ...conn.extraBody,
    };
    const res = await fetch(conn.chatUrl, { method: 'POST', headers: conn.headers, body: JSON.stringify(body), signal });
    if (!res.ok) throw new Error(`Model API ${res.status}: ${await res.text().catch(() => res.statusText)}`);
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string | null; tool_calls?: Array<{ function?: { name?: string; arguments?: string } }> } }>;
    };
    const message = data.choices?.[0]?.message ?? {};
    const tool_calls = (message.tool_calls ?? [])
      .filter((c) => c.function?.name)
      .map((c) => ({ name: String(c.function!.name), arguments: String(c.function!.arguments ?? '{}') }));
    return { content: message.content ?? '', tool_calls };
  } finally {
    cleanup();
  }
}

/** Single-shot completion helper used by Editor Agent & Subagents across all providers. */
export async function generateCompletionOnce(
  config: ModelConfig,
  systemPrompt: string,
  userPrompt: string,
  maxTokens = 400,
  secrets: Record<string, string> = {},
): Promise<string> {
  const effective = resolveEffectiveProvider(config);
  if (effective.protocol === 'mock') {
    return `[Mock Agent Note] Analyzed request (${userPrompt.length} chars): ${userPrompt.slice(0, 140)}`;
  }
  const syntheticPrompt: AssembledPrompt = {
    preset_id: 'single-shot',
    messages: [
      { id: 'sys', label: 'System', role: 'system', content: systemPrompt, raw_content: systemPrompt, tokens: 0 },
      { id: 'usr', label: 'User', role: 'user', content: userPrompt, raw_content: userPrompt, tokens: 0 },
    ],
    total_tokens: 0,
    max_prompt_tokens: 4096,
    max_context_tokens: 4096 + maxTokens,
    max_response_tokens: maxTokens,
    activated_lore: [],
    included_cards: [],
    macro_trace: [],
    macro_warnings: [],
    seed: config.seed,
    built_at: new Date().toISOString(),
  };
  return streamProviderCompletion({ ...config, stream: false }, secrets, syntheticPrompt, 0.4, 0.9, () => {});
}

function extractModelIds(provider: ProviderSpec, payload: unknown): string[] {
  if (provider.protocol === 'novelai') return [...NOVELAI_MODELS];
  if (Array.isArray(payload)) {
    return payload
      .map((item) => (typeof item === 'object' && item ? String((item as Record<string, unknown>).id ?? (item as Record<string, unknown>).name ?? '') : ''))
      .filter(Boolean);
  }
  if (!payload || typeof payload !== 'object') return [];
  const obj = payload as Record<string, unknown>;
  // Ollama /api/tags
  if (Array.isArray(obj.models)) {
    return obj.models
      .map((m) => (typeof m === 'object' && m ? String((m as Record<string, unknown>).name ?? (m as Record<string, unknown>).id ?? '') : ''))
      .filter(Boolean);
  }
  // KoboldAI Classic /api/v1/model
  if (typeof obj.result === 'string' && obj.result) return [obj.result];
  // HuggingFace TGI /info
  if (typeof obj.model_id === 'string' && obj.model_id) return [obj.model_id];
  // Cloudflare Workers AI /ai/models/search
  if (Array.isArray(obj.result)) {
    return obj.result
      .map((m) => (typeof m === 'object' && m ? String((m as Record<string, unknown>).name ?? (m as Record<string, unknown>).id ?? '') : ''))
      .filter(Boolean);
  }
  // OpenAI / Anthropic / xAI / Fireworks standard lists
  const list = obj.data ?? obj.languageModels ?? obj.items;
  if (Array.isArray(list)) {
    return list
      .map((m) => (typeof m === 'object' && m ? String((m as Record<string, unknown>).id ?? (m as Record<string, unknown>).name ?? '') : ''))
      .filter(Boolean);
  }
  return [];
}

/** Discover available model IDs across any SillyTavern 1.20.1 provider. */
export async function listProviderModels(
  config: ModelConfig,
  secrets: Record<string, string> = {},
): Promise<{ models: string[]; url: string }> {
  const conn = resolveConnection(config, secrets);
  if (conn.provider.protocol === 'mock') {
    return { models: ['mock-tavern-rp'], url: 'mock://local' };
  }
  if (conn.provider.protocol === 'novelai') {
    return { models: [...NOVELAI_MODELS], url: conn.baseUrl };
  }
  if (!conn.modelsUrl) {
    return { models: conn.provider.default_model ? [conn.provider.default_model] : [], url: conn.chatUrl };
  }
  const { signal, cleanup } = withTimeout(Math.min(conn.timeoutMs, 15_000));
  try {
    const res = await fetch(conn.modelsUrl, { headers: conn.headers, signal });
    if (!res.ok) {
      throw new Error(`Model list failed (${res.status} ${res.statusText})`);
    }
    const json = await res.json();
    const models = [...new Set(extractModelIds(conn.provider, json))].sort();
    return { models, url: conn.modelsUrl };
  } finally {
    cleanup();
  }
}

/** Probe a connection profile, returning latency, status, and discovered models. */
export async function testProviderConnection(
  config: ModelConfig,
  secrets: Record<string, string> = {},
): Promise<ConnectionTestResult> {
  const started = Date.now();
  const conn = resolveConnection(config, secrets);
  if (conn.provider.protocol === 'mock') {
    return {
      ok: true,
      status: 200,
      latency_ms: 0,
      resolved_url: 'mock://local',
      models: ['mock-tavern-rp'],
      message: 'Mock responder is ready (offline mode).',
    };
  }
  if (conn.provider.protocol === 'novelai') {
    const { signal, cleanup } = withTimeout(12_000);
    try {
      const res = await fetch('https://api.novelai.net/user/subscription', { headers: conn.headers, signal });
      return {
        ok: res.ok,
        status: res.status,
        latency_ms: Date.now() - started,
        resolved_url: 'https://api.novelai.net/user/subscription',
        models: [...NOVELAI_MODELS],
        message: res.ok ? 'Connected to NovelAI.' : `NovelAI returned ${res.status} ${res.statusText}`,
      };
    } catch (err) {
      return {
        ok: false,
        latency_ms: Date.now() - started,
        resolved_url: 'https://api.novelai.net/user/subscription',
        models: [...NOVELAI_MODELS],
        message: err instanceof Error ? err.message : String(err),
      };
    } finally {
      cleanup();
    }
  }
  try {
    const { models, url } = await listProviderModels(config, secrets);
    return {
      ok: true,
      status: 200,
      latency_ms: Date.now() - started,
      resolved_url: url,
      models,
      message: `Connected to ${conn.provider.name} (${models.length} model${models.length === 1 ? '' : 's'} found).`,
    };
  } catch (err) {
    return {
      ok: false,
      latency_ms: Date.now() - started,
      resolved_url: conn.modelsUrl ?? conn.chatUrl,
      models: [],
      message: err instanceof Error ? err.message : String(err),
    };
  }
}
