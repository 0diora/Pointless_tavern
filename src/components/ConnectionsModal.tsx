import { createMemo, createSignal, For, onMount, Show } from 'solid-js';
import {
  CheckCircle2,
  Copy,
  KeyRound,
  Plug,
  RefreshCw,
  Save,
  Trash2,
  X,
  XCircle,
} from 'lucide-solid';
import type {
  ApiType,
  ConnectionExtras,
  ConnectionProfile,
  ConnectionTestResult,
  ModelConfig,
  ProviderSpec,
  SecretSummary,
} from '../types/domain.ts';
import { ipcInvoke } from '../lib/ipc.ts';
import { notify, refreshAll, state, setState } from '../lib/store.ts';

const API_TYPE_TABS: Array<{ id: ApiType; label: string }> = [
  { id: 'mock', label: 'Mock' },
  { id: 'chat_completion', label: 'Chat Completion (26)' },
  { id: 'text_completion', label: 'Text Completion (15)' },
  { id: 'kobold_classic', label: 'KoboldAI Classic' },
  { id: 'novelai', label: 'NovelAI' },
  { id: 'horde', label: 'AI Horde' },
];

export function ConnectionsModal() {
  const [providers, setProviders] = createSignal<ProviderSpec[]>([]);
  const [profiles, setProfiles] = createSignal<ConnectionProfile[]>([]);
  const [secrets, setSecrets] = createSignal<SecretSummary[]>([]);
  const [selectedProfileId, setSelectedProfileId] = createSignal<string>(
    state.settings?.model.active_profile_id ?? '',
  );

  const cur = state.settings?.model;
  const [apiType, setApiType] = createSignal<ApiType>(
    cur?.api_type ?? (cur?.mode === 'mock' ? 'mock' : 'chat_completion'),
  );
  const [source, setSource] = createSignal<string>(
    cur?.source ?? (cur?.mode === 'mock' ? 'mock' : 'custom'),
  );
  const [profileName, setProfileName] = createSignal('');
  const [baseUrl, setBaseUrl] = createSignal(cur?.base_url ?? 'http://127.0.0.1:8080/v1');
  const [modelId, setModelId] = createSignal(cur?.model ?? 'local-model');
  const [stream, setStream] = createSignal(cur?.stream ?? true);
  const [seed, setSeed] = createSignal(cur?.seed ?? 42);
  const [timeoutSec, setTimeoutSec] = createSignal(Math.round((cur?.timeout_ms ?? 90_000) / 1000));
  const [extras, setExtras] = createSignal<ConnectionExtras>({ ...(cur?.extras ?? {}) });
  const [inlineKeyInput, setInlineKeyInput] = createSignal('');
  const [showKey, setShowKey] = createSignal(false);

  const [models, setModels] = createSignal<string[]>([]);
  const [fetchingModels, setFetchingModels] = createSignal(false);
  const [testing, setTesting] = createSignal(false);
  const [testResult, setTestResult] = createSignal<ConnectionTestResult | null>(null);
  const [showSecretsTab, setShowSecretsTab] = createSignal(false);

  onMount(async () => {
    try {
      const [provs, profs, secs] = await Promise.all([
        ipcInvoke<ProviderSpec[]>('list_providers'),
        ipcInvoke<ConnectionProfile[]>('list_connection_profiles'),
        ipcInvoke<SecretSummary[]>('list_secrets'),
      ]);
      setProviders(provs);
      setProfiles(profs);
      setSecrets(secs);
    } catch (err) {
      notify(`Failed to load connections: ${err instanceof Error ? err.message : String(err)}`);
    }
  });

  const filteredProviders = createMemo(() => providers().filter((p) => p.api_type === apiType()));
  const activeSpec = createMemo(() =>
    providers().find((p) => p.api_type === apiType() && p.source === source()) ??
    filteredProviders()[0] ??
    providers()[0],
  );

  const activeSecret = createMemo(() => {
    const sk = activeSpec()?.secret_key;
    if (!sk) return null;
    return secrets().find((s) => s.key === sk) ?? null;
  });

  const draftConfig = (): ModelConfig => ({
    mode: apiType() === 'mock' ? 'mock' : 'openai_compatible',
    api_type: apiType(),
    source: source(),
    base_url: baseUrl().trim(),
    api_key: inlineKeyInput().trim(),
    model: modelId().trim(),
    stream: stream(),
    seed: seed(),
    timeout_ms: Math.max(3, timeoutSec()) * 1000,
    active_profile_id: selectedProfileId() || undefined,
    extras: extras(),
  });

  const switchApiType = (next: ApiType) => {
    setApiType(next);
    const first = providers().find((p) => p.api_type === next);
    if (first) {
      setSource(first.source);
      setBaseUrl(first.default_base_url);
      if (first.default_model) setModelId(first.default_model);
      setTestResult(null);
      setModels([]);
    }
  };

  const switchSource = (nextSource: string) => {
    setSource(nextSource);
    const spec = providers().find((p) => p.api_type === apiType() && p.source === nextSource);
    if (spec) {
      setBaseUrl(spec.default_base_url);
      if (spec.default_model) setModelId(spec.default_model);
      setExtras({});
      setTestResult(null);
      setModels([]);
    }
  };

  const loadProfile = (id: string) => {
    setSelectedProfileId(id);
    const prof = profiles().find((p) => p.id === id);
    if (!prof) return;
    setProfileName(prof.name);
    setApiType(prof.api_type);
    setSource(prof.source);
    setBaseUrl(prof.base_url);
    setModelId(prof.model);
    setStream(prof.stream);
    setSeed(prof.seed);
    setTimeoutSec(Math.round((prof.timeout_ms ?? 90_000) / 1000));
    setExtras({ ...(prof.extras ?? {}) });
    setInlineKeyInput('');
    setTestResult(null);
  };

  const saveSecretForActive = async () => {
    const sk = activeSpec()?.secret_key;
    if (!sk) return;
    const next = await ipcInvoke<SecretSummary[]>('save_secret', {
      key: sk,
      value: inlineKeyInput(),
    });
    setSecrets(next);
    setInlineKeyInput('');
    notify(`Saved API key to vault secrets (${sk})`);
  };

  const clearSecret = async (key: string) => {
    const next = await ipcInvoke<SecretSummary[]>('delete_secret', { key });
    setSecrets(next);
    notify(`Removed secret ${key}`);
  };

  const saveProfile = async (asNew = false) => {
    const name =
      (asNew ? window.prompt('Connection profile name:', profileName() || activeSpec()?.name || 'New Profile') : profileName().trim() || activeSpec()?.name || 'Active Connection') ??
      '';
    if (!name.trim()) return;
    if (inlineKeyInput().trim() && activeSpec()?.secret_key) {
      await saveSecretForActive();
    }
    const next = await ipcInvoke<ConnectionProfile[]>('save_connection_profile', {
      profile: {
        id: asNew ? undefined : selectedProfileId() || undefined,
        name: name.trim(),
        api_type: apiType(),
        source: source(),
        base_url: baseUrl().trim(),
        model: modelId().trim(),
        stream: stream(),
        seed: seed(),
        timeout_ms: Math.max(3, timeoutSec()) * 1000,
        secret_key: activeSpec()?.secret_key,
        extras: extras(),
      },
    });
    setProfiles(next);
    setProfileName(name.trim());
    notify(`Saved profile "${name.trim()}"`);
  };

  const deleteProfile = async () => {
    if (!selectedProfileId()) return;
    const next = await ipcInvoke<ConnectionProfile[]>('delete_connection_profile', {
      id: selectedProfileId(),
    });
    setProfiles(next);
    setSelectedProfileId('');
    notify('Deleted connection profile');
  };

  const applyActiveConnection = async () => {
    if (!state.settings) return;
    if (inlineKeyInput().trim() && activeSpec()?.secret_key) {
      await saveSecretForActive();
    }
    const nextSettings = {
      ...state.settings,
      model: { ...draftConfig(), api_key: '' },
    };
    await ipcInvoke('save_settings', { settings: nextSettings });
    await refreshAll();
    setState('activeModal', null);
    notify(`Active connection: ${activeSpec()?.name ?? source()} (${modelId() || 'default'})`);
  };

  const runTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await ipcInvoke<ConnectionTestResult>('test_connection', { config: draftConfig() });
      setTestResult(res);
      if (res.models.length > 0) setModels(res.models);
    } catch (err) {
      setTestResult({
        ok: false,
        latency_ms: 0,
        resolved_url: baseUrl(),
        models: [],
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setTesting(false);
    }
  };

  const fetchModels = async () => {
    setFetchingModels(true);
    try {
      const res = await ipcInvoke<{ models: string[]; url: string }>('list_models', { config: draftConfig() });
      setModels(res.models);
      if (res.models.length > 0 && !res.models.includes(modelId())) {
        setModelId(res.models[0]);
      }
      notify(`Fetched ${res.models.length} model(s)`);
    } catch (err) {
      notify(`Model fetch failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setFetchingModels(false);
    }
  };

  const patchExtra = (key: keyof ConnectionExtras, value: string) => {
    setExtras((prev) => ({ ...prev, [key]: value }));
  };

  return (
    <div class="modal-backdrop" onClick={() => setState('activeModal', null)}>
      <div class="modal-card" style={{ width: 'min(780px, 100%)', 'max-height': '90vh' }} onClick={(e) => e.stopPropagation()}>
        <div class="modal-header">
          <div class="row">
            <Plug size={15} style={{ color: 'var(--accent)' }} />
            <span>Connections — SillyTavern 1.20.1 Provider Catalog</span>
          </div>
          <div class="row">
            <button
              class={`btn sm ${showSecretsTab() ? 'primary' : ''}`}
              onClick={() => setShowSecretsTab(!showSecretsTab())}
            >
              <KeyRound size={11} /> API Keys ({secrets().filter((s) => s.configured).length})
            </button>
            <button class="icon-btn" onClick={() => setState('activeModal', null)}>
              <X size={15} />
            </button>
          </div>
        </div>

        <div class="modal-body" style={{ gap: '10px' }}>
          <Show
            when={!showSecretsTab()}
            fallback={
              <div class="section-card" style={{ gap: '6px' }}>
                <div class="space-between">
                  <strong style={{ 'font-size': '12px' }}>Vault Secrets (`secrets.json`, gitignored)</strong>
                  <span class="badge mono">ST SECRET_KEYS parity</span>
                </div>
                <div class="muted" style={{ 'font-size': '11px' }}>
                  Keys are stored only in your local vault file and masked in the UI. They are never embedded in saved connection profiles or exports.
                </div>
                <div style={{ display: 'flex', 'flex-direction': 'column', gap: '4px', 'max-height': '360px', 'overflow-y': 'auto' }}>
                  <For each={secrets()}>
                    {(s) => (
                      <div class="space-between" style={{ padding: '4px 6px', background: 'var(--bg-input)', 'border-radius': '4px', 'font-size': '11.5px' }}>
                        <div class="row">
                          <span class={`badge ${s.configured ? 'green' : ''}`}>{s.configured ? 'SET' : 'EMPTY'}</span>
                          <strong>{s.label}</strong>
                          <span class="muted mono" style={{ 'font-size': '10.5px' }}>{s.key}</span>
                        </div>
                        <div class="row">
                          <Show when={s.configured}>
                            <span class="mono muted">{s.preview}</span>
                            <button class="icon-btn danger" onClick={() => clearSecret(s.key)} title="Delete key">
                              <Trash2 size={11} />
                            </button>
                          </Show>
                        </div>
                      </div>
                    )}
                  </For>
                </div>
              </div>
            }
          >
            {/* Saved Connection Profiles */}
            <div class="section-card">
              <div class="row wrap">
                <span style={{ 'font-size': '11.5px', 'font-weight': 650, color: 'var(--text-secondary)' }}>
                  PROFILE
                </span>
                <select
                  style={{ flex: 1, 'min-width': '180px' }}
                  value={selectedProfileId()}
                  onChange={(e) => loadProfile(e.currentTarget.value)}
                >
                  <option value="">— Select saved profile —</option>
                  <For each={profiles()}>
                    {(p) => <option value={p.id}>{p.name} ({p.source})</option>}
                  </For>
                </select>
                <button class="btn sm" onClick={() => saveProfile(false)} title="Save changes to profile">
                  <Save size={11} /> Save
                </button>
                <button class="btn sm" onClick={() => saveProfile(true)} title="Save as new profile">
                  <Copy size={11} /> New
                </button>
                <Show when={selectedProfileId()}>
                  <button class="icon-btn danger" onClick={deleteProfile} title="Delete profile">
                    <Trash2 size={12} />
                  </button>
                </Show>
              </div>
            </div>

            {/* API Family Tabs */}
            <div class="row wrap" style={{ gap: '4px' }}>
              <For each={API_TYPE_TABS}>
                {(tab) => (
                  <button
                    class={`btn sm ${apiType() === tab.id ? 'primary' : ''}`}
                    onClick={() => switchApiType(tab.id)}
                  >
                    {tab.label}
                  </button>
                )}
              </For>
            </div>

            {/* Provider & Endpoint Config */}
            <div class="section-card">
              <div style={{ display: 'grid', 'grid-template-columns': '1fr 1fr', gap: '8px' }}>
                <div class="field">
                  <label>Source / Backend ({filteredProviders().length})</label>
                  <select value={source()} onChange={(e) => switchSource(e.currentTarget.value)}>
                    <For each={filteredProviders()}>
                      {(p) => (
                        <option value={p.source}>
                          {p.name}{p.local ? ' (local)' : ''}
                        </option>
                      )}
                    </For>
                  </select>
                </div>
                <div class="field">
                  <label>Profile Label</label>
                  <input
                    value={profileName()}
                    placeholder={activeSpec()?.name ?? 'Connection name'}
                    onInput={(e) => setProfileName(e.currentTarget.value)}
                  />
                </div>
              </div>

              <Show when={activeSpec()?.notes}>
                <div class="muted" style={{ 'font-size': '11px' }}>{activeSpec()!.notes}</div>
              </Show>

              <Show when={apiType() !== 'mock'}>
                <div class="field">
                  <label>Endpoint / Server Base URL</label>
                  <input
                    class="mono"
                    value={baseUrl()}
                    onInput={(e) => setBaseUrl(e.currentTarget.value)}
                    placeholder={activeSpec()?.default_base_url}
                  />
                </div>

                {/* API Key backed by ST secrets.json */}
                <Show when={activeSpec()?.secret_key || activeSpec()?.protocol === 'horde'}>
                  <div class="field">
                    <label>
                      API Key ({activeSpec()?.secret_key ?? 'optional'})
                      <Show when={activeSecret()?.configured}>
                        <span class="badge green" style={{ 'margin-left': '6px' }}>
                          Saved: {activeSecret()!.preview}
                        </span>
                      </Show>
                    </label>
                    <div class="row">
                      <input
                        class="mono"
                        style={{ flex: 1 }}
                        type={showKey() ? 'text' : 'password'}
                        value={inlineKeyInput()}
                        onInput={(e) => setInlineKeyInput(e.currentTarget.value)}
                        placeholder={activeSecret()?.configured ? 'Leave blank to keep saved secret' : 'Enter API key…'}
                      />
                      <button class="btn sm" onClick={() => setShowKey(!showKey())}>
                        {showKey() ? 'Hide' : 'Show'}
                      </button>
                      <Show when={activeSpec()?.secret_key}>
                        <button class="btn sm" onClick={saveSecretForActive} disabled={!inlineKeyInput().trim()}>
                          Save Key
                        </button>
                      </Show>
                    </div>
                  </div>
                </Show>

                {/* Provider-specific fields (Region, Azure, Cloudflare Workers AI, Vertex, MiniMax) */}
                <For each={activeSpec()?.extra_fields ?? []}>
                  {(f) => (
                    <div class="field">
                      <label>{f.label}</label>
                      <Show
                        when={f.type === 'select'}
                        fallback={
                          <input
                            class="mono"
                            type={f.type === 'password' ? 'password' : 'text'}
                            value={extras()[f.key] ?? ''}
                            placeholder={f.placeholder}
                            onInput={(e) => {
                              patchExtra(f.key, e.currentTarget.value);
                              if (f.key === 'azure_base_url' && e.currentTarget.value.trim()) {
                                setBaseUrl(e.currentTarget.value.trim());
                              }
                            }}
                          />
                        }
                      >
                        <select
                          value={extras()[f.key] ?? f.options?.[0]?.value ?? ''}
                          onChange={(e) => {
                            patchExtra(f.key, e.currentTarget.value);
                            setBaseUrl(e.currentTarget.value);
                          }}
                        >
                          <For each={f.options ?? []}>
                            {(opt) => <option value={opt.value}>{opt.label}</option>}
                          </For>
                        </select>
                      </Show>
                    </div>
                  )}
                </For>

                {/* Reverse Proxy */}
                <Show when={activeSpec()?.supports_reverse_proxy}>
                  <div style={{ display: 'grid', 'grid-template-columns': '2fr 1fr', gap: '8px' }}>
                    <div class="field">
                      <label>Reverse Proxy URL (optional)</label>
                      <input
                        class="mono"
                        value={extras().reverse_proxy ?? ''}
                        onInput={(e) => patchExtra('reverse_proxy', e.currentTarget.value)}
                        placeholder="https://proxy.example.com/v1"
                      />
                    </div>
                    <div class="field">
                      <label>Proxy Password (optional)</label>
                      <input
                        class="mono"
                        type="password"
                        value={extras().proxy_password ?? ''}
                        onInput={(e) => patchExtra('proxy_password', e.currentTarget.value)}
                        placeholder="Optional token"
                      />
                    </div>
                  </div>
                </Show>

                {/* Model ID + Fetch Models */}
                <div class="field">
                  <label>Model ID</label>
                  <div class="row">
                    <input
                      class="mono"
                      style={{ flex: 1 }}
                      value={modelId()}
                      onInput={(e) => setModelId(e.currentTarget.value)}
                      placeholder={activeSpec()?.default_model ?? 'model-id'}
                    />
                    <button class="btn sm" onClick={fetchModels} disabled={fetchingModels()}>
                      <RefreshCw size={11} /> {fetchingModels() ? 'Fetching…' : 'Fetch Models'}
                    </button>
                  </div>
                  <Show when={models().length > 0}>
                    <select
                      class="mono"
                      style={{ 'margin-top': '4px' }}
                      value={models().includes(modelId()) ? modelId() : ''}
                      onChange={(e) => {
                        if (e.currentTarget.value) setModelId(e.currentTarget.value);
                      }}
                    >
                      <option value="">Pick from {models().length} discovered models…</option>
                      <For each={models()}>{(m) => <option value={m}>{m}</option>}</For>
                    </select>
                  </Show>
                </div>

                {/* Streaming / Seed / Timeout */}
                <div style={{ display: 'grid', 'grid-template-columns': '1fr 110px 110px', gap: '8px', 'align-items': 'end' }}>
                  <label class="row" style={{ cursor: 'pointer', 'font-size': '12px', height: '30px' }}>
                    <input
                      type="checkbox"
                      checked={stream()}
                      disabled={!activeSpec()?.supports_streaming}
                      onChange={(e) => setStream(e.currentTarget.checked)}
                    />
                    <span>Enable streaming ({activeSpec()?.supports_streaming ? 'supported' : 'non-streaming'})</span>
                  </label>
                  <div class="field">
                    <label>Seed</label>
                    <input
                      type="number"
                      value={seed()}
                      onInput={(e) => {
                        const v = Number.parseInt(e.currentTarget.value, 10);
                        if (!Number.isNaN(v)) setSeed(v);
                      }}
                    />
                  </div>
                  <div class="field">
                    <label>Timeout (s)</label>
                    <input
                      type="number"
                      value={timeoutSec()}
                      onInput={(e) => {
                        const v = Number.parseInt(e.currentTarget.value, 10);
                        if (!Number.isNaN(v) && v >= 3) setTimeoutSec(v);
                      }}
                    />
                  </div>
                </div>

                {/* Custom Headers & Extra Body JSON */}
                <details>
                  <summary style={{ cursor: 'pointer', 'font-size': '11.5px', color: 'var(--text-secondary)' }}>
                    Advanced: Custom Headers &amp; Additional Request Body JSON
                  </summary>
                  <div style={{ display: 'grid', 'grid-template-columns': '1fr 1fr', gap: '8px', 'margin-top': '8px' }}>
                    <div class="field">
                      <label>Custom Headers (JSON object)</label>
                      <textarea
                        class="mono"
                        rows={3}
                        placeholder='{"X-Custom": "value"}'
                        value={extras().custom_headers_json ?? ''}
                        onInput={(e) => patchExtra('custom_headers_json', e.currentTarget.value)}
                      />
                    </div>
                    <div class="field">
                      <label>Additional Body Params (JSON object)</label>
                      <textarea
                        class="mono"
                        rows={3}
                        placeholder='{"repetition_penalty": 1.08}'
                        value={extras().custom_body_json ?? ''}
                        onInput={(e) => patchExtra('custom_body_json', e.currentTarget.value)}
                      />
                    </div>
                  </div>
                </details>
              </Show>

              {/* Test Status */}
              <div class="space-between wrap" style={{ 'padding-top': '4px' }}>
                <button class="btn sm" onClick={runTest} disabled={testing()}>
                  <Plug size={11} /> {testing() ? 'Testing…' : 'Test Connection'}
                </button>
                <Show when={testResult()}>
                  {(res) => (
                    <div class="row" style={{ 'font-size': '11.5px', color: res().ok ? 'var(--green)' : 'var(--red)' }}>
                      {res().ok ? <CheckCircle2 size={13} /> : <XCircle size={13} />}
                      <span>{res().message} ({res().latency_ms}ms)</span>
                    </div>
                  )}
                </Show>
              </div>
            </div>
          </Show>
        </div>

        <div class="modal-footer">
          <span class="muted" style={{ 'margin-right': 'auto', 'font-size': '10.5px' }}>
            Clean-room SillyTavern 1.20.1 connection spec (45 adapters · local secrets.json).
          </span>
          <button class="btn" onClick={() => setState('activeModal', null)}>Cancel</button>
          <button class="btn primary" onClick={applyActiveConnection}>
            Connect &amp; Use
          </button>
        </div>
      </div>
    </div>
  );
}
