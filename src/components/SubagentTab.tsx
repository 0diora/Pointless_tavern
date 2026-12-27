import { createEffect, createSignal, For, Show } from 'solid-js';
import {
  FilePlus2,
  GitBranch,
  Play,
  Shield,
  Sparkles,
  Trash2,
} from 'lucide-solid';
import type { SubagentArtifact, SubagentSession } from '../types/domain.ts';
import { ipcInvoke } from '../lib/ipc.ts';
import {
  notify,
  refreshCards,
  refreshRuntimeLists,
  refreshWorkspaceData,
  setState,
  state,
} from '../lib/store.ts';

export function SubagentTab(props: { subagentId: string }) {
  const session = () => state.subagents.find((s) => s.id === props.subagentId);
  const [taskDraft, setTaskDraft] = createSignal('');

  createEffect(() => {
    const cur = session();
    setTaskDraft(cur?.task_prompt ?? '');
  });

  const run = async () => {
    const cur = session();
    if (!cur) return;
    const updated = await ipcInvoke<SubagentSession>('run_subagent', {
      id: cur.id,
      task_prompt: taskDraft().trim() || cur.task_prompt,
    });
    setState('subagents', (s) => s.id === cur.id, updated);
    await refreshRuntimeLists();
  };

  const applyToMessage = async (art: SubagentArtifact) => {
    if (!art.target_message_id) {
      await insertAsMessage(art);
      return;
    }
    const tr = await ipcInvoke('revise_message', {
      message_id: art.target_message_id,
      content: art.content,
      reason: `Applied from subagent "${session()?.title}"`,
    });
    setState('transcript', tr as typeof state.transcript);
    markArtifact(art.id, { applied: true });
    notify(`Applied artifact as new revision on ${art.target_message_id}`);
  };

  const insertAsMessage = async (art: SubagentArtifact) => {
    const tr = await ipcInvoke('add_message', {
      role: 'assistant',
      speaker: state.workspaceCards[0]?.name ?? 'Subagent Note',
      content: art.content,
    });
    setState('transcript', tr as typeof state.transcript);
    markArtifact(art.id, { applied: true });
    notify('Inserted artifact as a new transcript message');
  };

  const saveAsCard = async (art: SubagentArtifact) => {
    const name = window.prompt('Save artifact as workspace card named:', art.card_name || 'Subagent Draft');
    if (!name?.trim()) return;
    const created = await ipcInvoke<{ id: string; category: string }>('create_card', {
      category: art.card_category || 'characters',
      name: name.trim(),
      source: 'workspace',
    });
    const full = await ipcInvoke<Record<string, unknown>>('get_card', {
      category: created.category,
      id: created.id,
      source: 'workspace',
    });
    const sections = (full.sections as Array<Record<string, unknown>>) ?? [];
    if (sections[0]) sections[0].content = art.content;
    await ipcInvoke('save_card', { card: full, source: 'workspace' });
    await refreshCards();
    await refreshWorkspaceData();
    markArtifact(art.id, { applied: true });
    notify(`Saved artifact to workspace card ${created.category}/${created.id}`);
  };

  const openAsBranch = async (art: SubagentArtifact) => {
    const forkId = art.target_message_id ?? state.transcript?.messages.slice(-1)[0]?.id ?? null;
    await ipcInvoke('create_branch', {
      name: `sub-${Date.now().toString(36).slice(-4)}`,
      fork_message_id: forkId,
    });
    const tr = await ipcInvoke('add_message', {
      role: 'assistant',
      speaker: 'Subagent Draft',
      content: art.content,
    });
    setState('transcript', tr as typeof state.transcript);
    markArtifact(art.id, { applied: true });
    notify('Created new branch with subagent artifact');
  };

  const markArtifact = (artId: string, patch: Partial<SubagentArtifact>) => {
    const cur = session();
    if (!cur) return;
    setState(
      'subagents',
      (s) => s.id === cur.id,
      'artifacts',
      (a) => a.id === artId,
      patch,
    );
  };

  return (
    <Show when={session()} fallback={<div class="empty-state">Subagent session not found.</div>}>
      {(s) => (
        <div class="card-editor">
          <div class="space-between wrap">
            <div class="row wrap">
              <span class="badge purple">
                <Sparkles size={10} /> ISOLATED SUBAGENT
              </span>
              <span class="badge">{s().status}</span>
              <span class="badge green" title="Subagents only receive their explicit input packet, never the full RP history">
                <Shield size={10} /> Scoped Packet
              </span>
              <span class="badge red">Shell: OFF</span>
            </div>
            <button class="btn sm primary" onClick={run} disabled={s().status === 'running'}>
              <Play size={12} /> {s().status === 'running' ? 'Running…' : 'Run Subagent'}
            </button>
          </div>

          <div class="section-card">
            <div class="field">
              <label>Task Prompt</label>
              <textarea
                rows={2}
                value={taskDraft() || s().task_prompt}
                onInput={(e) => setTaskDraft(e.currentTarget.value)}
                placeholder="Describe what this scratch subagent should analyze, draft, or refine…"
              />
            </div>
            <div class="field">
              <label>Explicit Input Packet ({s().input_packet.selected_text.length} chars · {s().input_packet.message_ids.length} msg refs)</label>
              <div
                class="mono"
                style={{
                  background: 'var(--bg-input)',
                  border: '1px solid var(--border)',
                  'border-radius': '5px',
                  padding: '6px 8px',
                  'font-size': '11.5px',
                  'max-height': '90px',
                  'overflow-y': 'auto',
                  'white-space': 'pre-wrap',
                }}
              >
                {s().input_packet.selected_text || '(No text selected — blank scratch session)'}
              </div>
            </div>
          </div>

          <Show when={s().steps.length > 0}>
            <div class="section-card">
              <div style={{ 'font-weight': 650, 'font-size': '11.5px', color: 'var(--text-secondary)' }}>
                VISIBLE TOOL &amp; REASONING STEPS ({s().steps.length})
              </div>
              <For each={s().steps}>
                {(st) => (
                  <div style={{ 'font-size': '11.5px', padding: '4px 6px', background: 'var(--bg-elevated)', 'border-radius': '5px' }}>
                    <div class="row">
                      <span class="badge purple">{st.kind}</span>
                      <strong>{st.title}</strong>
                    </div>
                    <div class="muted mono" style={{ 'margin-top': '2px', 'white-space': 'pre-wrap' }}>{st.detail}</div>
                  </div>
                )}
              </For>
            </div>
          </Show>

          <For each={s().artifacts}>
            {(art) => (
              <Show when={!art.discarded}>
                <div class="section-card" style={{ 'border-color': art.applied ? 'var(--green)' : 'var(--purple)' }}>
                  <div class="space-between">
                    <div class="row">
                      <span class={`badge ${art.applied ? 'green' : 'purple'}`}>
                        {art.applied ? 'APPLIED' : 'ARTIFACT'}
                      </span>
                      <strong>{art.title}</strong>
                    </div>
                    <button class="icon-btn danger" onClick={() => markArtifact(art.id, { discarded: true })} title="Discard artifact">
                      <Trash2 size={12} />
                    </button>
                  </div>
                  <div class="mono" style={{ 'white-space': 'pre-wrap', background: 'var(--bg-input)', padding: '8px', 'border-radius': '5px', 'font-size': '12px' }}>
                    {art.content}
                  </div>
                  <div class="row wrap">
                    <Show when={art.target_message_id}>
                      <button class="btn sm success" onClick={() => applyToMessage(art)}>
                        Replace Message (New Revision)
                      </button>
                    </Show>
                    <button class="btn sm primary" onClick={() => insertAsMessage(art)}>
                      Insert to Chat
                    </button>
                    <button class="btn sm" onClick={() => saveAsCard(art)}>
                      <FilePlus2 size={11} /> Save as Card
                    </button>
                    <button class="btn sm" onClick={() => openAsBranch(art)}>
                      <GitBranch size={11} /> New Branch
                    </button>
                    <button class="btn sm danger" onClick={() => markArtifact(art.id, { discarded: true })}>
                      Discard
                    </button>
                  </div>
                </div>
              </Show>
            )}
          </For>
        </div>
      )}
    </Show>
  );
}
