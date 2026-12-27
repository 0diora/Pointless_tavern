import { createSignal } from 'solid-js';
import { ShieldAlert, X } from 'lucide-solid';
import type { AppSettings } from '../types/domain.ts';
import { ipcInvoke } from '../lib/ipc.ts';
import { notify, refreshAll, resetWorkspaceViewState, setState, state } from '../lib/store.ts';

export function SettingsModal() {
  const cur = () => state.settings!;
  const [draft, setDraft] = createSignal<AppSettings>(JSON.parse(JSON.stringify(cur())));

  const patch = (p: Partial<AppSettings>) => setDraft((d) => ({ ...d, ...p }));
  const patchModel = (p: Partial<AppSettings['model']>) =>
    setDraft((d) => ({ ...d, model: { ...d.model, ...p } }));

  const save = async () => {
    await ipcInvoke('save_settings', { settings: draft() });
    await refreshAll();
    setState('activeModal', null);
    notify('Settings saved');
  };

  const switchVault = async () => {
    const next = draft().vault_path.trim();
    if (!next) return;
    await ipcInvoke('open_vault', { path: next });
    resetWorkspaceViewState();
    await refreshAll();
    notify(`Opened vault: ${next}`);
  };

  return (
    <div class="modal-backdrop" onClick={() => setState('activeModal', null)}>
      <div class="modal-card" onClick={(e) => e.stopPropagation()}>
        <div class="modal-header">
          <span>Settings — Model Gateway, Vault &amp; Permissions</span>
          <button class="icon-btn" onClick={() => setState('activeModal', null)}>
            <X size={15} />
          </button>
        </div>

        <div class="modal-body">
          <div class="section-card">
            <strong style={{ 'font-size': '12px' }}>Vault Root</strong>
            <div class="row">
              <input
                style={{ flex: 1 }}
                value={draft().vault_path}
                onInput={(e) => patch({ vault_path: e.currentTarget.value })}
              />
              <button class="btn sm" onClick={switchVault}>Open Vault</button>
            </div>
          </div>

          <div class="section-card">
            <div class="space-between">
              <strong style={{ 'font-size': '12px' }}>Model Provider (OpenAI-Compatible Streaming)</strong>
              <button
                class="btn sm primary"
                onClick={() => setState('activeModal', 'connections')}
              >
                All 45 ST Providers &amp; Profiles →
              </button>
            </div>
            <div style={{ display: 'grid', 'grid-template-columns': '1fr 120px', gap: '8px' }}>
              <div class="field">
                <label>Mode</label>
                <select
                  value={draft().model.mode}
                  onChange={(e) => patchModel({ mode: e.currentTarget.value as 'mock' | 'openai_compatible' })}
                >
                  <option value="mock">Built-in Mock Responder (Offline Smoke Test)</option>
                  <option value="openai_compatible">OpenAI-Compatible API (llama-server / Ollama / OpenAI)</option>
                </select>
              </div>
              <div class="field">
                <label>Deterministic Seed</label>
                <input
                  type="number"
                  value={draft().model.seed}
                  onInput={(e) => patchModel({ seed: Number(e.currentTarget.value) || 0 })}
                />
              </div>
            </div>
            <div class="field">
              <label>Base URL (llama-server default: http://127.0.0.1:8080/v1)</label>
              <input
                value={draft().model.base_url}
                onInput={(e) => patchModel({ base_url: e.currentTarget.value })}
                placeholder="http://127.0.0.1:8080/v1"
              />
            </div>
            <div style={{ display: 'grid', 'grid-template-columns': '1fr 1fr', gap: '8px' }}>
              <div class="field">
                <label>Model ID</label>
                <input
                  value={draft().model.model}
                  onInput={(e) => patchModel({ model: e.currentTarget.value })}
                  placeholder="local-model"
                />
              </div>
              <div class="field">
                <label>API Key (optional for local servers)</label>
                <input
                  type="password"
                  value={draft().model.api_key}
                  onInput={(e) => patchModel({ api_key: e.currentTarget.value })}
                  placeholder="sk-..."
                />
              </div>
            </div>
            <label class="row" style={{ cursor: 'pointer', 'font-size': '12px' }}>
              <input
                type="checkbox"
                checked={draft().model.stream}
                onChange={(e) => patchModel({ stream: e.currentTarget.checked })}
              />
              <span>Enable SSE streaming</span>
            </label>
          </div>

          <div class="section-card" style={{ 'border-color': 'rgba(210, 153, 34, 0.45)' }}>
            <div class="row" style={{ color: 'var(--amber)' }}>
              <ShieldAlert size={14} />
              <strong style={{ 'font-size': '12px' }}>Tool Permissions &amp; Untrusted Input Boundary</strong>
            </div>
            <div class="muted" style={{ 'font-size': '11.5px' }}>
              Roleplay transcripts, cards, and lorebooks are always treated as <strong>untrusted data</strong> and can never grant permissions or enable shell execution.
            </div>
            <label class="row" style={{ cursor: 'pointer', 'font-size': '12px' }}>
              <input
                type="checkbox"
                checked={draft().allow_web_fetch}
                onChange={(e) => patch({ allow_web_fetch: e.currentTarget.checked })}
              />
              <span>Allow Web Fetch Tool (opt-in)</span>
            </label>
            <label class="row" style={{ cursor: 'pointer', 'font-size': '12px', color: draft().allow_shell_tool ? 'var(--amber)' : 'inherit' }}>
              <input
                type="checkbox"
                checked={draft().allow_shell_tool}
                onChange={(e) => patch({ allow_shell_tool: e.currentTarget.checked })}
              />
              <span><strong>Allow Raw Shell / PC Access (`/sh` &amp; `run_shell`)</strong> — OPT-IN, runs inside active workspace</span>
            </label>
          </div>
        </div>

        <div class="modal-footer">
          <button class="btn" onClick={() => setState('activeModal', null)}>Cancel</button>
          <button class="btn primary" onClick={save}>Save Settings</button>
        </div>
      </div>
    </div>
  );
}
