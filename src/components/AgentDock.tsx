import { createEffect, createSignal, For, Show } from 'solid-js';
import {
  Bot,
  Check,
  FileText,
  RotateCcw,
  Send,
  Trash2,
  X,
} from 'lucide-solid';
import type { ToolProposal } from '../types/domain.ts';
import { ipcInvoke } from '../lib/ipc.ts';
import {
  notify,
  refreshCards,
  refreshOpenFileTab,
  refreshRuntimeLists,
  refreshWorkspaceData,
  sendEditorAgentMessage,
  setEditorAgentOpen,
  setState,
  state,
} from '../lib/store.ts';
import { DiffView } from './DiffView.tsx';

export function AgentDock() {
  const [input, setInput] = createSignal('');
  let scrollRef: HTMLDivElement | undefined;

  createEffect(() => {
    void state.editorAgentMessages.length;
    void state.proposals.length;
    if (scrollRef) scrollRef.scrollTop = scrollRef.scrollHeight;
  });

  const activeFileTab = () => {
    const t = state.tabs.find((x) => x.id === state.activeTabId);
    return t && t.kind === 'file' ? t : null;
  };

  const pendingProposals = () => state.proposals.filter((p) => p.status === 'pending');

  const unlinkedProposals = () => {
    const linkedIds = new Set(
      state.editorAgentMessages.map((m) => m.proposalId).filter((id): id is string => Boolean(id)),
    );
    return state.proposals.filter((p) => !linkedIds.has(p.id));
  };

  const submit = async (customPrompt?: string) => {
    const prompt = (customPrompt ?? input()).trim();
    if (!prompt || state.editorAgentBusy) return;
    if (!customPrompt) setInput('');
    await sendEditorAgentMessage(prompt);
  };

  const approve = async (prop: ToolProposal) => {
    await ipcInvoke('apply_proposal', { id: prop.id });
    if (prop.target_path) await refreshOpenFileTab(prop.target_path);
    await Promise.all([refreshWorkspaceData(), refreshCards(), refreshRuntimeLists()]);
    notify(`Applied ${prop.target_path ?? prop.tool_name}`);
  };

  const reject = async (prop: ToolProposal) => {
    await ipcInvoke('reject_proposal', { id: prop.id });
    await refreshRuntimeLists();
    notify(`Rejected ${prop.tool_name}`);
  };

  const undo = async (prop: ToolProposal) => {
    await ipcInvoke('undo_proposal', { id: prop.id });
    if (prop.target_path) await refreshOpenFileTab(prop.target_path);
    await Promise.all([refreshWorkspaceData(), refreshCards(), refreshRuntimeLists()]);
    notify(`Reverted ${prop.target_path ?? prop.tool_name}`);
  };

  return (
    <aside class="agent-dock">
      <div class="drawer-header" style={{ height: '32px' }}>
        <div class="drawer-title" style={{ 'font-size': '11.5px' }}>
          <Bot size={13} style={{ color: 'var(--accent)' }} />
          <span>Agent</span>
          <Show when={pendingProposals().length > 0}>
            <span class="badge amber">{pendingProposals().length} diff</span>
          </Show>
        </div>
        <div class="row">
          <Show when={state.editorAgentMessages.length > 0}>
            <button
              class="icon-btn"
              title="Clear thread"
              onClick={() => setState('editorAgentMessages', [])}
            >
              <Trash2 size={12} />
            </button>
          </Show>
          <button
            class="icon-btn"
            title="Close Agent panel"
            onClick={() => setEditorAgentOpen(false)}
          >
            <X size={13} />
          </button>
        </div>
      </div>

      <div class="drawer-body" ref={scrollRef} style={{ gap: '8px', padding: '10px' }}>
        <Show
          when={state.editorAgentMessages.length > 0 || state.proposals.length > 0}
          fallback={
            <div class="empty-state" style={{ gap: '10px' }}>
              <Bot size={22} style={{ opacity: 0.45 }} />
              <div style={{ 'font-size': '12px', color: 'var(--text-secondary)', 'font-weight': 550 }}>
                Assistant / Agent Thread
              </div>
              <div style={{ 'font-size': '11.5px', 'max-width': '240px', 'line-height': 1.5 }}>
                Ask questions about your active file, or request edits that come back as reviewable diffs.
              </div>
              <div class="row wrap" style={{ 'justify-content': 'center', gap: '5px' }}>
                <button
                  class="btn sm"
                  onClick={() => submit('Summarize this file')}
                >
                  Summarize
                </button>
                <button
                  class="btn sm"
                  onClick={() => submit('Draft an outline in notes/draft.md')}
                >
                  Draft notes/draft.md
                </button>
              </div>
            </div>
          }
        >
          <For each={state.editorAgentMessages}>
            {(m) => {
              const linkedProp = () =>
                m.proposalId ? state.proposals.find((p) => p.id === m.proposalId) : undefined;
              return (
                <div class={`agent-msg ${m.role}`}>
                  <Show when={m.role === 'user' && m.fileRef}>
                    <div class="row" style={{ 'font-size': '10.5px', color: 'var(--text-muted)' }}>
                      <FileText size={10} />
                      <span class="mono">{m.fileRef}</span>
                    </div>
                  </Show>
                  <div>{m.content}</div>
                  <Show when={linkedProp()}>
                    {(prop) => (
                      <div
                        class="section-card"
                        style={{
                          padding: '7px',
                          'margin-top': '4px',
                          'border-color':
                            prop().status === 'pending'
                              ? 'var(--amber)'
                              : prop().status === 'approved'
                                ? 'var(--green)'
                                : 'var(--border)',
                        }}
                      >
                        <div class="space-between">
                          <span class="mono" style={{ 'font-size': '11px', 'font-weight': 600 }}>
                            {prop().target_path ?? prop().tool_name}
                          </span>
                          <span
                            class={`badge ${
                              prop().status === 'pending'
                                ? 'amber'
                                : prop().status === 'approved'
                                  ? 'green'
                                  : 'red'
                            }`}
                          >
                            {prop().status}
                          </span>
                        </div>
                        <DiffView diff={prop().diff} />
                        <div class="row">
                          <Show when={prop().status === 'pending'}>
                            <button class="btn sm success" onClick={() => approve(prop())}>
                              <Check size={11} /> Approve
                            </button>
                            <button class="btn sm danger" onClick={() => reject(prop())}>
                              <X size={11} /> Reject
                            </button>
                          </Show>
                          <Show when={prop().status === 'approved'}>
                            <button class="btn sm" onClick={() => undo(prop())}>
                              <RotateCcw size={11} /> Undo
                            </button>
                          </Show>
                        </div>
                      </div>
                    )}
                  </Show>
                </div>
              );
            }}
          </For>
          <For each={unlinkedProposals()}>
            {(prop) => (
              <div
                class="section-card"
                style={{
                  padding: '7px',
                  'border-color':
                    prop.status === 'pending'
                      ? 'var(--amber)'
                      : prop.status === 'approved'
                        ? 'var(--green)'
                        : 'var(--border)',
                }}
              >
                <div class="space-between">
                  <span class="mono" style={{ 'font-size': '11px', 'font-weight': 600 }}>
                    {prop.target_path ?? prop.tool_name}
                  </span>
                  <span
                    class={`badge ${
                      prop.status === 'pending'
                        ? 'amber'
                        : prop.status === 'approved'
                          ? 'green'
                          : 'red'
                    }`}
                  >
                    {prop.status}
                  </span>
                </div>
                <DiffView diff={prop.diff} />
                <div class="row">
                  <Show when={prop.status === 'pending'}>
                    <button class="btn sm success" onClick={() => approve(prop)}>
                      <Check size={11} /> Approve
                    </button>
                    <button class="btn sm danger" onClick={() => reject(prop)}>
                      <X size={11} /> Reject
                    </button>
                  </Show>
                  <Show when={prop.status === 'approved'}>
                    <button class="btn sm" onClick={() => undo(prop)}>
                      <RotateCcw size={11} /> Undo
                    </button>
                  </Show>
                </div>
              </div>
            )}
          </For>
        </Show>

        <Show when={state.editorAgentBusy}>
          <div class="agent-msg assistant muted">Thinking…</div>
        </Show>
      </div>

      <div
        style={{
          padding: '8px',
          'border-top': '1px solid var(--border)',
          background: 'var(--bg-panel)',
          display: 'flex',
          'flex-direction': 'column',
          gap: '6px',
        }}
      >
        <Show when={activeFileTab()}>
          {(ft) => (
            <div class="row" style={{ 'font-size': '10.5px', color: 'var(--text-muted)' }}>
              <span class="badge mono" style={{ 'max-width': '100%', overflow: 'hidden', 'text-overflow': 'ellipsis' }}>
                <FileText size={10} /> {ft().path}
              </span>
            </div>
          )}
        </Show>
        <div class="row" style={{ 'align-items': 'flex-end' }}>
          <textarea
            rows={2}
            style={{ flex: 1, resize: 'none', 'font-size': '12px', padding: '6px 8px' }}
            value={input()}
            placeholder="Ask anything or describe an edit…"
            onInput={(e) => setInput(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void submit();
              }
            }}
          />
          <button
            class="btn primary"
            style={{ height: '30px', padding: '0 9px' }}
            onClick={() => submit()}
            disabled={state.editorAgentBusy}
            title="Send to Agent (Enter)"
          >
            <Send size={12} />
          </button>
        </div>
      </div>
    </aside>
  );
}
