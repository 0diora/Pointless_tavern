import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { TavernBackend } from '../server/backend.ts';
import { PROVIDER_CATALOG, ST_SECRET_KEYS } from '../server/providers.ts';
import { listProviderModels, resolveConnection, streamProviderCompletion } from '../server/llm.ts';
import type { AssembledPrompt } from '../src/types/domain.ts';

const tmpDirs: string[] = [];
const servers: http.Server[] = [];

function makeBackend(): TavernBackend {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-conn-'));
  tmpDirs.push(dir);
  fs.cpSync(path.resolve(process.cwd(), 'user/data'), dir, { recursive: true });
  return new TavernBackend(dir);
}

async function startStubServer(handler: http.RequestListener): Promise<string> {
  const srv = http.createServer(handler);
  servers.push(srv);
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const addr = srv.address() as { port: number };
  return `http://127.0.0.1:${addr.port}`;
}

const dummyPrompt: AssembledPrompt = {
  preset_id: 'test',
  messages: [
    { id: 'sys', label: 'System', role: 'system', content: 'Be terse.', raw_content: 'Be terse.', tokens: 3 },
    { id: 'u1', label: 'User', role: 'user', content: 'Say hi.', raw_content: 'Say hi.', tokens: 3 },
  ],
  total_tokens: 6,
  max_prompt_tokens: 1024,
  max_context_tokens: 1280,
  max_response_tokens: 128,
  activated_lore: [],
  included_cards: [],
  macro_trace: [],
  macro_warnings: [],
  seed: 42,
  built_at: new Date().toISOString(),
};

afterEach(async () => {
  while (servers.length) {
    const s = servers.pop()!;
    await new Promise<void>((r) => s.close(() => r()));
  }
  while (tmpDirs.length) fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
});

describe('SillyTavern 1.20.1 Connections parity', () => {
  it('registers all 26 chat completion sources, 15 text completion backends, Kobold, NovelAI, Horde, and Mock', () => {
    const chat = PROVIDER_CATALOG.filter((p) => p.api_type === 'chat_completion');
    const text = PROVIDER_CATALOG.filter((p) => p.api_type === 'text_completion');
    expect(chat).toHaveLength(26);
    expect(text).toHaveLength(15);
    expect(PROVIDER_CATALOG.some((p) => p.api_type === 'kobold_classic')).toBe(true);
    expect(PROVIDER_CATALOG.some((p) => p.api_type === 'novelai')).toBe(true);
    expect(PROVIDER_CATALOG.some((p) => p.api_type === 'horde')).toBe(true);
    expect(PROVIDER_CATALOG.some((p) => p.api_type === 'mock')).toBe(true);
    expect(PROVIDER_CATALOG).toHaveLength(45);
  });

  it('resolves provider-specific URLs, auth headers, reverse proxy, Azure, and Cloudflare Workers AI', () => {
    const claude = resolveConnection(
      { mode: 'openai_compatible', api_type: 'chat_completion', source: 'claude', base_url: '', api_key: '', model: 'claude-sonnet-4-20250514', stream: true, seed: 1 },
      { [ST_SECRET_KEYS.claude]: 'sk-ant-test' },
    );
    expect(claude.chatUrl).toBe('https://api.anthropic.com/v1/messages');
    expect(claude.headers['x-api-key']).toBe('sk-ant-test');
    expect(claude.headers['anthropic-version']).toBe('2023-06-01');

    const gemini = resolveConnection(
      { mode: 'openai_compatible', api_type: 'chat_completion', source: 'makersuite', base_url: '', api_key: '', model: 'gemini-2.5-flash', stream: true, seed: 1 },
      { [ST_SECRET_KEYS.makersuite]: 'AIza-secret' },
    );
    expect(gemini.chatUrl).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse');
    expect(gemini.headers['x-goog-api-key']).toBe('AIza-secret');

    const proxied = resolveConnection(
      {
        mode: 'openai_compatible',
        api_type: 'chat_completion',
        source: 'openai',
        base_url: 'https://api.openai.com/v1',
        api_key: 'should-not-win',
        model: 'gpt-4o-mini',
        stream: true,
        seed: 1,
        extras: { reverse_proxy: 'https://my-proxy.example/v1', proxy_password: 'px-pw' },
      },
      { [ST_SECRET_KEYS.openai]: 'sk-real' },
    );
    expect(proxied.chatUrl).toBe('https://my-proxy.example/v1/chat/completions');
    expect(proxied.headers.Authorization).toBe('Bearer px-pw');

    const azure = resolveConnection({
      mode: 'openai_compatible',
      api_type: 'chat_completion',
      source: 'azure_openai',
      base_url: '',
      api_key: 'az-key',
      model: 'gpt4',
      stream: true,
      seed: 1,
      extras: { azure_base_url: 'https://myres.openai.azure.com', azure_deployment_name: 'prod-4o', azure_api_version: '2024-10-21' },
    });
    expect(azure.chatUrl).toBe('https://myres.openai.azure.com/openai/deployments/prod-4o/chat/completions?api-version=2024-10-21');
    expect(azure.headers['api-key']).toBe('az-key');

    const workers = resolveConnection({
      mode: 'openai_compatible',
      api_type: 'chat_completion',
      source: 'workers_ai',
      base_url: 'https://api.cloudflare.com/client/v4/accounts',
      api_key: 'cf-tok',
      model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
      stream: true,
      seed: 1,
      extras: { workers_ai_account_id: 'acc123' },
    });
    expect(workers.chatUrl).toBe('https://api.cloudflare.com/client/v4/accounts/acc123/ai/v1/chat/completions');
    expect(workers.modelsUrl).toBe('https://api.cloudflare.com/client/v4/accounts/acc123/ai/models/search');
  });

  it('masks secrets in UI listings and persists connection profiles cleanly', () => {
    const b = makeBackend();
    const listAfter = b.saveSecret(ST_SECRET_KEYS.openrouter, 'sk-or-v1-1234567890abcdef');
    const row = listAfter.find((s) => s.key === ST_SECRET_KEYS.openrouter)!;
    expect(row.configured).toBe(true);
    expect(row.preview).toBe('sk-o••••cdef');
    expect(row.preview).not.toContain('1234567890');

    b.saveConnectionProfile({
      name: 'My Claude',
      api_type: 'chat_completion',
      source: 'claude',
      base_url: 'https://api.anthropic.com/v1',
      model: 'claude-sonnet-4-20250514',
      stream: true,
      seed: 7,
      timeout_ms: 60_000,
    });
    const saved = b.listConnectionProfiles().find((p) => p.name === 'My Claude')!;
    expect(saved).toBeTruthy();

    const updatedSettings = b.activateConnectionProfile(saved.id);
    expect(updatedSettings.model.api_type).toBe('chat_completion');
    expect(updatedSettings.model.source).toBe('claude');
    expect(updatedSettings.model.api_key).toBe(''); // secrets never copied into settings
  });

  it('streams Anthropic SSE, Gemini SSE, Ollama NDJSON, and discovers models over real HTTP', async () => {
    let seenAnthropicAuth = '';
    const url = await startStubServer((req, res) => {
      if (req.url === '/v1/messages') {
        seenAnthropicAuth = String(req.headers['x-api-key'] ?? '');
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write('event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Ahoy "}}\n\n');
        res.write('event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"captain"}}\n\n');
        res.end();
        return;
      }
      if (req.url === '/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write('data: {"candidates":[{"content":{"parts":[{"text":"Fog "}]}}]}\n\n');
        res.write('data: {"candidates":[{"content":{"parts":[{"text":"lifts."}]}}]}\n\n');
        res.end();
        return;
      }
      if (req.url === '/api/tags') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ models: [{ name: 'llama3.2:latest' }, { name: 'qwen2.5:14b' }] }));
        return;
      }
      if (req.url === '/api/generate') {
        res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
        res.write('{"response":"Bell ","done":false}\n');
        res.write('{"response":"tolls.","done":true}\n');
        res.end();
        return;
      }
      res.writeHead(404);
      res.end();
    });

    // Anthropic SSE
    let antOut = '';
    await streamProviderCompletion(
      { mode: 'openai_compatible', api_type: 'chat_completion', source: 'claude', base_url: `${url}/v1`, api_key: '', model: 'claude-sonnet-4-20250514', stream: true, seed: 1 },
      { [ST_SECRET_KEYS.claude]: 'ant-key-99' },
      dummyPrompt,
      0.7,
      0.9,
      (t) => { antOut += t; },
    );
    expect(seenAnthropicAuth).toBe('ant-key-99');
    expect(antOut).toBe('Ahoy captain');

    // Gemini SSE
    let gemOut = '';
    await streamProviderCompletion(
      { mode: 'openai_compatible', api_type: 'chat_completion', source: 'makersuite', base_url: url, api_key: 'gem-k', model: 'gemini-2.5-flash', stream: true, seed: 1 },
      {},
      dummyPrompt,
      0.7,
      0.9,
      (t) => { gemOut += t; },
    );
    expect(gemOut).toBe('Fog lifts.');

    // Ollama model discovery + NDJSON stream
    const ollamaModels = await listProviderModels({
      mode: 'openai_compatible',
      api_type: 'text_completion',
      source: 'ollama',
      base_url: url,
      api_key: '',
      model: 'llama3.2:latest',
      stream: true,
      seed: 1,
    });
    expect(ollamaModels.models).toEqual(['llama3.2:latest', 'qwen2.5:14b']);

    let ollamaOut = '';
    await streamProviderCompletion(
      { mode: 'openai_compatible', api_type: 'text_completion', source: 'ollama', base_url: url, api_key: '', model: 'llama3.2:latest', stream: true, seed: 1 },
      {},
      dummyPrompt,
      0.7,
      0.9,
      (t) => { ollamaOut += t; },
    );
    expect(ollamaOut).toBe('Bell tolls.');
  });
});
