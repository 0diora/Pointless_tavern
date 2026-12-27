import { createSignal, For, Show } from 'solid-js';
import {
  Check,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  X,
} from 'lucide-solid';
import { FileJson2, Lock, Pin, Sparkles } from 'lucide-solid';
import type { AssembledPrompt, FilePermission, MacroResult, ToolProposal, TranscriptState } from '../types/domain.ts';
import { ipcInvoke } from '../lib/ipc.ts';
import {
  notify,
  openHarnessFile,
  openWorkspaceFile,
  refreshCards,
  refreshRuntimeLists,
  refreshWorkspaceData,
  saveHarnessSettings,
  setState,
  state,
} from '../lib/store.ts';
import { shortTime } from '../lib/utils.ts';
import { DiffView } from './DiffView.tsx';

export function InspectorDrawer() {
  const [macroInput, setMacroInput] = createSignal('{{char}} & {{user}} | tide={{$world_tide}} | roll={{roll::1d20}} | {{>char | upper}}');
  const [macroResult, setMacroResult] = createSignal<MacroResult | null>(null);
  const [showRaw, setShowRaw] = createSignal(false);

  const pendingCount = () => state.proposals.filter((p) => p.status === 'pending').length;

  const rebuildPrompt = async () => {
    const p = await ipcInvoke<AssembledPrompt>('assemble_prompt', { input: '' });
    setState('assembledPrompt', p);
    notify(`Prompt rebuilt (${p.total_tokens}/${p.max_prompt_tokens} tokens)`);
  };

  const runMacroTest = async () => {
    const res = await ipcInvoke<MacroResult>('preview_macros', {
      template: macroInput(),
      seed: state.settings?.model.seed ?? 42,
    });
    setMacroResult(res);
  };

  const approveProposal = async (prop: ToolProposal) => {
    const res = await ipcInvoke<{ proposal: ToolProposal; transcript?: TranscriptState }>('apply_proposal', { id: prop.id });
    if (res.transcript) setState('transcript', res.transcript);
    await Promise.all([refreshCards(), refreshWorkspaceData(), refreshRuntimeLists()]);
    notify(`Approved ${prop.tool_name}`);
  };

  const rejectProposal = async (prop: ToolProposal) => {
    await ipcInvoke('reject_proposal', { id: prop.id });
    await refreshRuntimeLists();
    notify(`Rejected ${prop.tool_name}`);
  };

  const undoProposal = async (prop: ToolProposal) => {
    const res = await ipcInvoke<{ proposal: ToolProposal; transcript?: TranscriptState }>('undo_proposal', { id: prop.id });
    if (res.transcript) setState('transcript', res.transcript);
    await Promise.all([refreshCards(), refreshWorkspaceData(), refreshRuntimeLists()]);
    notify(`Undid ${prop.tool_name}`);
  };

  return (
    <aside class="right-drawer wide">
      <div class="drawer-header">
        <div class="drawer-title">Inspector</div>
        <div class="row">
          <button class="icon-btn" onClick={rebuildPrompt} title="Reassemble prompt">
            <RefreshCw size={13} />
          </button>
          <button class="icon-btn" onClick={() => setState('rightDrawer', null)} title="Close Inspector">
            <X size={14} />
          </button>
        </div>
      </div>

      <div class="cat-tabs" style={{ padding: '6px 8px', 'border-bottom': '1px solid var(--border)' }}>
        <button class={`cat-tab ${state.inspectorTab === 'prompt' ? 'active' : ''}`} onClick={() => setState('inspectorTab', 'prompt')}>
          Prompt
        </button>
        <button class={`cat-tab ${state.inspectorTab === 'state' ? 'active' : ''}`} onClick={() => setState('inspectorTab', 'state')}>
          State &amp; Vars
        </button>
        <button class={`cat-tab ${state.inspectorTab === 'trace' ? 'active' : ''}`} onClick={() => setState('inspectorTab', 'trace')}>
          Trace ({state.trace.length})
        </button>
        <button class={`cat-tab ${state.inspectorTab === 'diffs' ? 'active' : ''}`} onClick={() => setState('inspectorTab', 'diffs')}>
          Diffs {pendingCount() > 0 ? `(${pendingCount()})` : ''}
        </button>
        <button class={`cat-tab ${state.inspectorTab === 'harness' ? 'active' : ''}`} onClick={() => setState('inspectorTab', 'harness')}>
          Harness {state.harness ? `(${state.harness.stats.included})` : ''}
        </button>
      </div>

      <div class="drawer-body">
        {/* PROMPT PREVIEW & MACRO SANDBOX */}
        <Show when={state.inspectorTab === 'prompt'}>
          <Show when={state.assembledPrompt}>
            {(p) => (
              <>
                <div class="section-card" style={{ padding: '8px' }}>
                  <div class="space-between">
                    <span class="mono" style={{ 'font-size': '11.5px' }}>
                      <strong>{p().total_tokens}</strong> / {p().max_prompt_tokens} prompt tokens
                    </span>
                    <span class="badge blue">seed {p().seed}</span>
                  </div>
                  <div style={{ height: '5px', background: 'var(--bg-input)', 'border-radius': '3px', overflow: 'hidden' }}>
                    <div
                      style={{
                        height: '100%',
                        width: `${Math.min(100, (p().total_tokens / Math.max(1, p().max_prompt_tokens)) * 100)}%`,
                        background: p().total_tokens > p().max_prompt_tokens ? 'var(--red)' : 'var(--accent)',
                      }}
                    />
                  </div>
                  <div class="row wrap" style={{ gap: '4px', 'font-size': '10.5px' }}>
                    <span class="badge green">cards: {p().included_cards.length}</span>
                    <span class="badge purple">lore: {p().activated_lore.length}</span>
                    <span class="badge">macros: {p().macro_trace.length}</span>
                    <label class="row" style={{ 'margin-left': 'auto', cursor: 'pointer' }}>
                      <input type="checkbox" checked={showRaw()} onChange={(e) => setShowRaw(e.currentTarget.checked)} />
                      <span>Raw</span>
                    </label>
                  </div>
                  <Show when={p().macro_warnings.length > 0}>
                    <div style={{ color: 'var(--amber)', 'font-size': '11px' }}>
                      ⚠ {p().macro_warnings.join(' · ')}
                    </div>
                  </Show>
                </div>

                <For each={p().messages}>
                  {(m) => (
                    <div class="section-card" style={{ padding: '7px' }}>
                      <div class="space-between">
                        <div class="row wrap">
                          <span class="badge blue">{m.role}</span>
                          <strong style={{ 'font-size': '11px' }}>{m.label}</strong>
                          <Show when={m.untrusted}>
                            <span class="badge amber" title="Tagged untrusted — cannot alter tool permissions">
                              <ShieldAlert size={9} /> untrusted
                            </span>
                          </Show>
                        </div>
                        <span class="muted mono" style={{ 'font-size': '10px' }}>{m.tokens}t</span>
                      </div>
                      <div class="mono" style={{ 'font-size': '11px', 'white-space': 'pre-wrap', color: 'var(--text-secondary)', 'max-height': '120px', 'overflow-y': 'auto' }}>
                        {showRaw() ? m.raw_content : m.content}
                      </div>
                    </div>
                  )}
                </For>
              </>
            )}
          </Show>

          <div class="section-card" style={{ padding: '8px' }}>
            <div class="space-between">
              <strong style={{ 'font-size': '11.5px' }}>ST Macros 2.0 Sandbox</strong>
              <button class="btn sm primary" onClick={runMacroTest}>Expand</button>
            </div>
            <textarea
              class="mono"
              rows={2}
              style={{ 'font-size': '11.5px' }}
              value={macroInput()}
              onInput={(e) => setMacroInput(e.currentTarget.value)}
            />
            <Show when={macroResult()}>
              {(mr) => (
                <div style={{ display: 'flex', 'flex-direction': 'column', gap: '4px' }}>
                  <div class="mono" style={{ background: 'var(--bg-input)', padding: '6px', 'border-radius': '4px', 'font-size': '11.5px', color: 'var(--green)' }}>
                    {mr().output}
                  </div>
                  <For each={mr().trace}>
                    {(t) => (
                      <div class="muted mono" style={{ 'font-size': '10px' }}>
                        #{t.step} {t.raw} → {JSON.stringify(t.resolved)}
                      </div>
                    )}
                  </For>
                </div>
              )}
            </Show>
          </div>
        </Show>

        {/* WORLD STATE & VARIABLES */}
        <Show when={state.inspectorTab === 'state'}>
          <div class="section-card">
            <strong style={{ 'font-size': '11.5px' }}>Rolling Summary</strong>
            <div style={{ 'font-size': '12px', color: 'var(--text-secondary)', 'white-space': 'pre-wrap' }}>
              {state.activeWorkspace?.rolling_summary || '(Empty)'}
            </div>
          </div>

          <div class="section-card">
            <strong style={{ 'font-size': '11.5px' }}>Workspace Local Vars (.var)</strong>
            <pre class="mono" style={{ margin: 0, 'font-size': '11px', color: 'var(--accent)' }}>
              {JSON.stringify({ ...(state.activeWorkspace?.variables ?? {}), ...(state.transcript?.local_vars ?? {}) }, null, 2)}
            </pre>
          </div>

          <div class="section-card">
            <strong style={{ 'font-size': '11.5px' }}>Global Vars ($var)</strong>
            <pre class="mono" style={{ margin: 0, 'font-size': '11px', color: 'var(--green)' }}>
              {JSON.stringify(state.globalVars, null, 2)}
            </pre>
          </div>

          <div class="section-card">
            <strong style={{ 'font-size': '11.5px' }}>Workspace Cards ({state.workspaceCards.length})</strong>
            <For each={state.workspaceCards}>
              {(c) => (
                <div class="space-between" style={{ 'font-size': '11.5px' }}>
                  <span>{c.name}</span>
                  <span class="badge mono">{c.path}</span>
                </div>
              )}
            </For>
          </div>
        </Show>

        {/* AGENT & SUBAGENT TRACE */}
        <Show when={state.inspectorTab === 'trace'}>
          <Show when={state.trace.length === 0}>
            <div class="empty-state">No agent or subagent steps yet. Switch mode to Agent and send an instruction!</div>
          </Show>
          <For each={[...state.trace].reverse()}>
            {(step) => (
              <div class="section-card" style={{ padding: '7px' }}>
                <div class="space-between">
                  <div class="row">
                    <span class="badge purple">{step.actor}</span>
                    <span class="badge">{step.kind}</span>
                  </div>
                  <span class="muted mono" style={{ 'font-size': '10px' }}>{shortTime(step.ts)}</span>
                </div>
                <strong style={{ 'font-size': '11.5px' }}>{step.title}</strong>
                <div class="muted mono" style={{ 'font-size': '10.5px', 'white-space': 'pre-wrap' }}>{step.detail}</div>
              </div>
            )}
          </For>
        </Show>

        {/* DIFFS & APPROVALS */}
        <Show when={state.inspectorTab === 'diffs'}>
          <Show when={state.proposals.length === 0}>
            <div class="empty-state">
              No pending agent diffs. Switch toolbar pill to <strong>Agent</strong> and send e.g. <em>Create card "Old Watchman"</em>.
            </div>
          </Show>
          <For each={state.proposals}>
            {(prop) => (
              <div class="section-card" style={{ 'border-color': prop.status === 'pending' ? 'var(--amber)' : 'var(--border)' }}>
                <div class="space-between">
                  <div class="row">
                    <span class={`badge ${prop.status === 'pending' ? 'amber' : prop.status === 'approved' ? 'green' : 'red'}`}>
                      {prop.status}
                    </span>
                    <strong style={{ 'font-size': '11.5px' }}>{prop.tool_name}</strong>
                  </div>
                  <span class="muted mono" style={{ 'font-size': '10px' }}>{shortTime(prop.created_at)}</span>
                </div>
                <div style={{ 'font-size': '12px' }}>{prop.summary}</div>
                <DiffView diff={prop.diff} />
                <div class="row">
                  <Show when={prop.status === 'pending'}>
                    <button class="btn sm success" onClick={() => approveProposal(prop)}>
                      <Check size={11} /> Approve
                    </button>
                    <button class="btn sm danger" onClick={() => rejectProposal(prop)}>
                      <X size={11} /> Reject
                    </button>
                  </Show>
                  <Show when={prop.status === 'approved'}>
                    <button class="btn sm" onClick={() => undoProposal(prop)}>
                      <RotateCcw size={11} /> Undo
                    </button>
                  </Show>
                </div>
              </div>
            )}
          </For>
        </Show>

        {/* HARNESS GRANTS */}
        <Show when={state.inspectorTab === 'harness'}>
          <Show when={state.harness} fallback={<div class="empty-state">Harness unavailable in this workspace.</div>}>
            {(h) => (
              <>
                <div class="section-card" style={{ padding: '8px' }}>
                  <div class="space-between">
                    <strong style={{ 'font-size': '11.5px' }}>Harness · {h().chat_id}</strong>
                    <button class="btn xs" onClick={() => openHarnessFile()} title="Open chat_history.json">
                      <FileJson2 size={9} /> open file
                    </button>
                  </div>
                  <div class="mono muted" style={{ 'font-size': '10px' }}>
                    {h().file_path} · branch {h().branch_id} · {h().transcript_messages} msgs
                  </div>
                  <div class="harness-bar">
                    <div
                      class={`harness-bar-fill ${h().stats.truncated ? 'warn' : ''}`}
                      style={{ width: `${Math.min(100, (h().stats.tokens / Math.max(1, h().stats.budget_tokens)) * 100)}%` }}
                    />
                  </div>
                  <div class="row wrap" style={{ gap: '4px', 'font-size': '10.5px' }}>
                    <span class="badge green">{h().stats.included} in context</span>
                    <span class="badge blue">{h().stats.tokens} tok</span>
                    <span class="badge">budget {h().stats.budget_tokens}</span>
                    <Show when={h().stats.files_hidden > 0}>
                      <span class="badge red">
                        <Lock size={8} /> {h().stats.files_hidden} no-access
                      </span>
                    </Show>
                  </div>
                </div>

                <div class="section-card" style={{ padding: '8px', 'font-size': '11px' }}>
                  <span class="muted">
                    r/w grants now belong to each workflow button. Open a button’s gear to set its file tree.
                  </span>
                </div>
              </>
            )}
          </Show>
        </Show>
      </div>
    </aside>
  );
}
