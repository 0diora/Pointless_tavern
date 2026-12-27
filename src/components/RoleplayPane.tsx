import { createEffect, createSignal, For, Show } from 'solid-js';
import {
  ChevronLeft,
  ChevronRight,
  Edit3,
  GitBranch,
  RotateCcw,
  Send,
  Sparkles,
  Trash2,
} from 'lucide-solid';
import type { TranscriptMessage, TranscriptState } from '../types/domain.ts';
import { ipcInvoke } from '../lib/ipc.ts';
import { ButtonBar } from './ButtonBar.tsx';
import {
  launchSubagent,
  notify,
  sendChatMessage,
  setState,
  state,
} from '../lib/store.ts';

export function RoleplayPane() {
  const [composer, setComposer] = createSignal('');
  const [editingId, setEditingId] = createSignal<string | null>(null);
  const [editDraft, setEditDraft] = createSignal('');
  let scrollRef: HTMLDivElement | undefined;

  createEffect(() => {
    void state.transcript?.messages.length;
    void state.streamingText;
    if (scrollRef) scrollRef.scrollTop = scrollRef.scrollHeight;
  });

  const handleSend = async () => {
    const txt = composer().trim();
    if (!txt || state.streaming) return;
    setComposer('');
    await sendChatMessage(txt);
  };

  const handleSendToSubagent = async (msg?: TranscriptMessage) => {
    const selection = window.getSelection()?.toString().trim() ?? '';
    const text =
      selection ||
      msg?.content ||
      composer().trim() ||
      state.transcript?.messages.slice(-1)[0]?.content ||
      '';
    const ids = msg ? [msg.id] : [];
    const label = msg ? `Subagent: ${msg.speaker}` : 'Scratch Subagent';
    await launchSubagent({
      title: label,
      task_prompt: state.chatMode === 'agent' && composer().trim()
        ? composer().trim()
        : 'Refine, critique, or extract structured card/lore details from this snippet.',
      selected_text: text,
      message_ids: ids,
    });
  };

  const saveEdit = async (msg: TranscriptMessage) => {
    const next = editDraft();
    setEditingId(null);
    if (next === msg.content) return;
    const tr = await ipcInvoke<TranscriptState>('revise_message', {
      message_id: msg.id,
      content: next,
      reason: 'inline edit',
    });
    setState('transcript', tr);
    notify(`Saved revision r${msg.revisions.length + 1} on ${msg.id}`);
  };

  const stepRevision = async (msg: TranscriptMessage, delta: -1 | 1) => {
    const target = msg.active_rev_index + delta;
    if (target < 0 || target >= msg.revisions.length) return;
    const tr = await ipcInvoke<TranscriptState>('select_revision', {
      message_id: msg.id,
      rev_index: target,
    });
    setState('transcript', tr);
  };

  const toggleDelete = async (msg: TranscriptMessage) => {
    const tr = await ipcInvoke<TranscriptState>('delete_message', {
      message_id: msg.id,
      deleted: !msg.deleted,
    });
    setState('transcript', tr);
  };

  const createBranchFrom = async (forkMsgId: string | null) => {
    const name = window.prompt('New branch name:', `branch-${(state.transcript?.branches.length ?? 1) + 1}`);
    if (!name?.trim()) return;
    const tr = await ipcInvoke<TranscriptState>('create_branch', {
      name: name.trim(),
      fork_message_id: forkMsgId,
    });
    setState('transcript', tr);
    notify(`Switched to new branch "${name.trim()}"`);
  };

  const switchBranch = async (branchId: string) => {
    setEditingId(null);
    const tr = await ipcInvoke<TranscriptState>('get_transcript', { branch_id: branchId });
    setState('transcript', tr);
  };

  const activeChar = () => {
    const activeRef = state.activeWorkspace?.active_char_card;
    const found =
      (activeRef && state.workspaceCards.find((c) => `${c.category}/${c.id}` === activeRef)) ||
      state.workspaceCards.find((c) => c.category === 'characters') ||
      state.workspaceCards[0];
    return found?.name ?? 'Assistant';
  };

  return (
    <section class="rp-pane">
      <div class="rp-header">
        <div class="row">
          <strong style={{ 'font-size': '12px' }}>Roleplay Transcript</strong>
          <span class="badge mono">{state.transcript?.chat_id ?? 'session-01'}</span>
          <select
            class="tb-select"
            style={{ height: '22px', 'font-size': '11px' }}
            value={state.transcript?.active_branch_id ?? 'main'}
            onChange={(e) => switchBranch(e.currentTarget.value)}
            title="Switch append-only branch"
          >
            <For each={state.transcript?.branches ?? []}>
              {(br) => <option value={br.id}>⎇ {br.name}</option>}
            </For>
          </select>
          <button
            class="icon-btn"
            onClick={() => createBranchFrom(state.transcript?.messages.slice(-1)[0]?.id ?? null)}
            title="Fork new branch from latest message"
          >
            <GitBranch size={13} />
          </button>
        </div>

        <div class="row">
          <span class="badge" title="Append-only JSONL events recorded">
            {state.transcript?.all_events_count ?? 0} events
          </span>
          <span class={`badge ${state.chatMode === 'agent' ? 'purple' : 'blue'}`}>
            {state.chatMode === 'agent' ? 'AGENT MODE' : `RP · ${activeChar()}`}
          </span>
        </div>
      </div>

      <div class="transcript-scroll" ref={scrollRef}>
        <For each={state.transcript?.messages ?? []}>
          {(msg) => (
            <article class={`msg-card ${msg.role} ${msg.deleted ? 'deleted' : ''}`}>
              <div class="msg-header">
                <div class="row">
                  <span class="msg-speaker">{msg.speaker}</span>
                  <span class="badge">{msg.role}</span>
                  <Show when={msg.revisions.length > 1}>
                    <span class="badge blue mono" title="Revision history — non-destructive undo/redo">
                      <button
                        class="icon-btn"
                        style={{ width: '14px', height: '14px' }}
                        onClick={() => stepRevision(msg, -1)}
                        disabled={msg.active_rev_index === 0}
                      >
                        <ChevronLeft size={10} />
                      </button>
                      r{msg.active_rev_index + 1}/{msg.revisions.length}
                      <button
                        class="icon-btn"
                        style={{ width: '14px', height: '14px' }}
                        onClick={() => stepRevision(msg, 1)}
                        disabled={msg.active_rev_index >= msg.revisions.length - 1}
                      >
                        <ChevronRight size={10} />
                      </button>
                    </span>
                  </Show>
                </div>

                <div class="msg-actions">
                  <button
                    class="icon-btn"
                    title="Send this message (or highlighted selection) to a new Subagent tab"
                    onClick={() => handleSendToSubagent(msg)}
                  >
                    <Sparkles size={12} style={{ color: 'var(--purple)' }} />
                  </button>
                  <button
                    class="icon-btn"
                    title="Edit (creates new revision; never overwrites history)"
                    onClick={() => {
                      setEditingId(msg.id);
                      setEditDraft(msg.content);
                    }}
                  >
                    <Edit3 size={12} />
                  </button>
                  <button
                    class="icon-btn"
                    title="Fork new branch from this message"
                    onClick={() => createBranchFrom(msg.id)}
                  >
                    <GitBranch size={12} />
                  </button>
                  <button
                    class="icon-btn danger"
                    title={msg.deleted ? 'Restore message' : 'Soft-delete message'}
                    onClick={() => toggleDelete(msg)}
                  >
                    {msg.deleted ? <RotateCcw size={12} /> : <Trash2 size={12} />}
                  </button>
                </div>
              </div>

              <Show
                when={editingId() === msg.id}
                fallback={<div class="msg-body">{msg.content}</div>}
              >
                <div style={{ display: 'flex', 'flex-direction': 'column', gap: '6px' }}>
                  <textarea
                    rows={4}
                    style={{ width: '100%', 'font-size': '12.5px' }}
                    value={editDraft()}
                    onInput={(e) => setEditDraft(e.currentTarget.value)}
                  />
                  <div class="row">
                    <button class="btn sm primary" onClick={() => saveEdit(msg)}>
                      Save Revision
                    </button>
                    <button class="btn sm" onClick={() => setEditingId(null)}>
                      Cancel
                    </button>
                  </div>
                </div>
              </Show>
            </article>
          )}
        </For>

        <For each={state.roleplay}>
          {(entry) => (
            <article class="msg-card assistant roleplay-output">
              <div class="msg-header">
                <div class="row">
                  <span class="msg-speaker">{entry.label}</span>
                  <span class="badge purple">roleplay output</span>
                </div>
              </div>
              <div class="msg-body">{entry.text}</div>
            </article>
          )}
        </For>

        <Show when={state.streaming}>
          <article class="msg-card assistant">
            <div class="msg-header">
              <div class="row">
                <span class="msg-speaker">{state.chatMode === 'agent' ? 'Agent' : activeChar()}</span>
                <span class="badge purple">streaming</span>
              </div>
            </div>
            <div class="msg-body">
              {state.streamingText}
              <span class="cursor-blink" />
            </div>
          </article>
        </Show>
      </div>

      <ButtonBar input={composer} />

      <div class="composer-bar">
        <textarea
          class="composer-input"
          value={composer()}
          placeholder={
            state.chatMode === 'agent'
              ? 'Agent instruction (e.g. Create card "Old Watchman", Add lore about drowned quarry, Branch chat, Patch latest message)...'
              : `Write as ${state.activeWorkspace?.user_name ?? 'Rowan'}… (Enter to send, Shift+Enter for newline)`
          }
          onInput={(e) => setComposer(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void handleSend();
            }
          }}
        />
        <div style={{ display: 'flex', 'flex-direction': 'column', gap: '5px' }}>
          <button
            class={`btn ${state.chatMode === 'agent' ? '' : 'primary'}`}
            style={state.chatMode === 'agent' ? { background: '#5b3c96', 'border-color': 'var(--purple)', color: '#fff' } : {}}
            onClick={handleSend}
            disabled={state.streaming}
          >
            <Send size={13} /> Send
          </button>
          <button
            class="btn sm"
            onClick={() => handleSendToSubagent()}
            title="Send selected text or draft context into a new isolated Subagent tab"
          >
            <Sparkles size={11} style={{ color: 'var(--purple)' }} /> Subagent
          </button>
        </div>
      </div>
    </section>
  );
}
