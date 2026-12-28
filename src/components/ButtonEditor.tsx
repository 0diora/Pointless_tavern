import { createSignal, For, Show } from 'solid-js';
import { X } from 'lucide-solid';
import type { ButtonFileGrant, ButtonHistoryEntry, ButtonRole, FileEntry, ReadGrant, WorkflowButton } from '../types/domain.ts';
import { deleteButtonDef, notify, saveButtonDef, setState, state } from '../lib/store.ts';
import { ipcInvoke } from '../lib/ipc.ts';

const EMPTY: Partial<WorkflowButton> = {
  label: '',
  system_prompt: '',
  role: 'user',
  files: {},
  allow_outside: false,
  outside_paths: [],
  allow_internet: false,
  roleplay_output: false,
  tools: [],
  budget_tokens: 12000,
};

interface TreeRow {
  path: string;
  name: string;
  depth: number;
  kind: 'dir' | 'file';
  files: string[];
}

/** The workflow tree, flattened, with every file/folder path collected for folder-level grants. */
function treeRows(entries: FileEntry[], depth = 0): TreeRow[] {
  const rows: TreeRow[] = [];
  for (const e of entries) {
    if (e.kind === 'dir') {
      const children = treeRows(e.children ?? [], depth + 1);
      rows.push({ path: e.path, name: e.name, depth, kind: 'dir', files: children.flatMap((c) => (c.kind === 'file' ? [c.path] : c.files)) });
      rows.push(...children);
    } else {
      rows.push({ path: e.path, name: e.name, depth, kind: 'file', files: [e.path] });
    }
  }
  return rows;
}

const R_TITLE: Record<ReadGrant, string> = {
  off: 'r off — not in the AI context. Click for soft.',
  soft: 'r soft (green) — available to the AI. Click for hard.',
  hard: 'r hard (red) — placed in the AI context immediately. Click to turn off.',
};

export function ButtonEditor(props: { target: string }) {
  const existing = () => (props.target === 'new' ? null : state.buttons.find((b) => b.id === props.target) ?? null);
  const [draft, setDraft] = createSignal<Partial<WorkflowButton>>(existing() ? { ...existing()! } : { ...EMPTY });
  const [outsideText, setOutsideText] = createSignal((existing()?.outside_paths ?? []).join('\n'));
  const [busy, setBusy] = createSignal(false);
  const [history, setHistory] = createSignal<ButtonHistoryEntry[]>([]);
  const [historyOpen, setHistoryOpen] = createSignal(false);

  const loadHistory = async () => {
    const id = existing()?.id;
    if (!id) return;
    try {
      setHistory(await ipcInvoke<ButtonHistoryEntry[]>('list_button_history', { button_id: id, limit: 20 }));
    } catch (err) {
      notify(`History failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };
  void loadHistory();

  const grantOf = (p: string): ButtonFileGrant => draft().files?.[p] ?? { r: 'off', w: false };

  const setGrant = (paths: string[], patch: Partial<ButtonFileGrant>) => {
    const files = { ...(draft().files ?? {}) };
    for (const p of paths) {
      const next = { ...grantOf(p), ...patch };
      if (next.r === 'off' && !next.w) delete files[p];
      else files[p] = next;
    }
    setDraft({ ...draft(), files });
  };

  /** Folder row shows the shared r value, or "mixed" when its files disagree. */
  const folderR = (paths: string[]): ReadGrant | 'mixed' => {
    const values = new Set(paths.map((p) => grantOf(p).r));
    return values.size === 1 ? [...values][0] : 'mixed';
  };

  const nextR = (value: ReadGrant | 'mixed'): ReadGrant => (value === 'off' ? 'soft' : value === 'soft' ? 'hard' : 'off');

  const save = async () => {
    const d = draft();
    if (!d.label?.trim()) {
      notify('Give the button a name first');
      return;
    }
    setBusy(true);
    const ok = await saveButtonDef({
      ...d,
      label: d.label.trim(),
      outside_paths: outsideText().split('\n').map((s) => s.trim()).filter(Boolean),
    });
    setBusy(false);
    if (ok) setState('buttonEditor', null);
  };

  const remove = async () => {
    const id = existing()?.id;
    if (!id || !window.confirm(`Delete button "${existing()?.label}"? Its history file is kept.`)) return;
    await deleteButtonDef(id);
    setState('buttonEditor', null);
  };

  return (
    <div class="modal-backdrop" onClick={() => setState('buttonEditor', null)}>
      <div class="modal-card button-editor" style={{ width: 'min(680px, 100%)' }} onClick={(e) => e.stopPropagation()}>
        <div class="modal-header">
          <strong>{existing() ? `Edit button · ${existing()!.label}` : 'New workflow button'}</strong>
          <button class="icon-btn" onClick={() => setState('buttonEditor', null)} title="Close (Esc)">
            <X size={13} />
          </button>
        </div>

        <div class="modal-body be-body">
          <div class="be-row">
            <label class="be-field" style={{ flex: 1 }}>
              <span>Name</span>
              <input value={draft().label ?? ''} onInput={(e) => setDraft({ ...draft(), label: e.currentTarget.value })} />
            </label>
            <label class="be-field">
              <span title="Maximum estimated tokens for this button's run (prompt plus files). Default 12000.">Budget (tokens)</span>
              <input
                type="number"
                min={512}
                max={200000}
                step={500}
                value={draft().budget_tokens ?? 12000}
                onInput={(e) => setDraft({ ...draft(), budget_tokens: Number(e.currentTarget.value) || 12000 })}
              />
            </label>
            <label class="be-field">
              <span title="Role the button's prompt message is sent with. Default: user.">Prompt role</span>
              <select
                value={draft().role ?? 'user'}
                onChange={(e) => setDraft({ ...draft(), role: e.currentTarget.value as ButtonRole })}
              >
                <option value="user">user</option>
                <option value="system">system</option>
                <option value="assistant">assistant</option>
              </select>
            </label>
          </div>

          <label class="be-field">
            <span>System prompt (includes how to edit files)</span>
            <textarea
              rows={6}
              value={draft().system_prompt ?? ''}
              onInput={(e) => setDraft({ ...draft(), system_prompt: e.currentTarget.value })}
            />
          </label>

          <div class="be-field">
            <span>
              File tree for this button <em class="be-hint">— r: off / green soft / red hard · w: edit</em>
            </span>
            <div class="be-tree">
              <For each={treeRows(state.files)}>
                {(row) => (
                  <Show
                    when={row.kind === 'file'}
                    fallback={
                      <div class="be-row-line" style={{ 'padding-left': `${6 + row.depth * 14}px` }}>
                        <span class="be-name be-dir">{row.name}/</span>
                        <FolderSwitches
                          r={folderR(row.files)}
                          w={row.files.every((p) => grantOf(p).w)}
                          onR={() => setGrant(row.files, { r: nextR(folderR(row.files)) })}
                          onW={() => setGrant(row.files, { w: !row.files.every((p) => grantOf(p).w) })}
                        />
                      </div>
                    }
                  >
                    <div class="be-row-line" style={{ 'padding-left': `${6 + row.depth * 14}px` }}>
                      <span class="be-name" title={row.path}>{row.name}</span>
                      <FolderSwitches
                        r={grantOf(row.path).r}
                        w={grantOf(row.path).w}
                        onR={() => setGrant([row.path], { r: nextR(grantOf(row.path).r) })}
                        onW={() => setGrant([row.path], { w: !grantOf(row.path).w })}
                      />
                    </div>
                  </Show>
                )}
              </For>
            </div>
          </div>

          <div class="be-field">
            <label class="be-check" title="When on, this button can read and write the paths listed below, outside the workspace. Off by default.">
              <input
                type="checkbox"
                checked={!!draft().allow_outside}
                onChange={(e) => setDraft({ ...draft(), allow_outside: e.currentTarget.checked })}
              />
              Allow files outside the workspace
            </label>
            <textarea
              rows={3}
              placeholder={'Absolute folders or files, one per line, e.g. /home/you/Documents/novel'}
              value={outsideText()}
              disabled={!draft().allow_outside}
              onInput={(e) => setOutsideText(e.currentTarget.value)}
            />
          </div>

          <div class="be-row" style={{ 'flex-wrap': 'wrap' }}>
            <span class="muted" style={{ 'font-size': '11px' }}>Tools for this button:</span>
            <Show when={state.tools.length} fallback={<span class="muted" style={{ 'font-size': '11px' }}>none defined — add one from the Tools dock</span>}>
              <For each={state.tools}>
                {(tool) => (
                  <label class="be-check" title={tool.description}>
                    <input
                      type="checkbox"
                      checked={(draft().tools ?? []).includes(tool.name)}
                      onChange={(e) => {
                        const cur = (draft().tools ?? []).filter((t) => t !== tool.name);
                        setDraft({ ...draft(), tools: e.currentTarget.checked ? [...cur, tool.name] : cur });
                      }}
                    />
                    {tool.name}
                  </label>
                )}
              </For>
            </Show>
          </div>
          <div class="be-row">
            <label class="be-check" title="Switch for internet access. Stored with the button; the model call itself is not sandboxed by this switch.">
              <input
                type="checkbox"
                checked={!!draft().allow_internet}
                onChange={(e) => setDraft({ ...draft(), allow_internet: e.currentTarget.checked })}
              />
              Allow internet
            </label>
            <label class="be-check" title="When on, this button's output is appended to the roleplay field.">
              <input
                type="checkbox"
                checked={!!draft().roleplay_output}
                onChange={(e) => setDraft({ ...draft(), roleplay_output: e.currentTarget.checked })}
              />
              Output to roleplay field
            </label>
          </div>
        </div>

        <Show when={existing()}>
          <div class="be-history">
            <button
              type="button"
              class="be-check"
              onClick={() => {
                setHistoryOpen(!historyOpen());
                if (historyOpen()) void loadHistory();
              }}
            >
              {historyOpen() ? '▾' : '▸'} Run history ({history().length} shown)
            </button>
            <Show when={historyOpen()}>
              <Show when={history().length} fallback={<span class="muted">No runs yet.</span>}>
                <For each={history()}>
                  {(h) => (
                    <div class="be-hist-row">
                      <div class="mono muted" style={{ 'font-size': '10px' }}>
                        {h.ts.replace('T', ' ').slice(0, 19)}
                        {h.writes_applied.length ? ` · wrote ${h.writes_applied.join(', ')}` : ''}
                        {h.writes_denied.length ? ` · ${h.writes_denied.length} refused` : ''}
                        {h.dropped.length ? ` · ${h.dropped.length} soft file(s) dropped` : ''}
                      </div>
                      <div class="be-hist-out">{h.output || '(empty output)'}</div>
                    </div>
                  )}
                </For>
              </Show>
            </Show>
          </div>
        </Show>

        <div class="modal-footer be-footer">
          <Show when={existing()}>
            <button class="btn sm danger" onClick={remove}>Delete</button>
          </Show>
          <div style={{ flex: 1 }} />
          <button class="btn sm" onClick={() => setState('buttonEditor', null)}>Cancel</button>
          <button class="btn sm primary" disabled={busy()} onClick={save}>
            {busy() ? 'Saving…' : 'Save button'}
          </button>
        </div>
      </div>
    </div>
  );
}

function FolderSwitches(props: { r: ReadGrant | 'mixed'; w: boolean; onR: () => void; onW: () => void }) {
  const title = () => (props.r === 'mixed' ? 'Files in this folder differ. Click to set them all.' : R_TITLE[props.r]);
  return (
    <span class="be-switches">
      <button
        type="button"
        class={`tri-r ${props.r === 'mixed' ? 'mixed' : props.r}`}
        title={title()}
        onClick={props.onR}
      >
        r{props.r === 'mixed' ? '≠' : ''}
      </button>
      <button
        type="button"
        class={`tog-w ${props.w ? 'on' : ''}`}
        title={props.w ? 'w on — this button may edit it. Click to turn off.' : 'w off — this button may not edit it. Click to turn on.'}
        onClick={props.onW}
      >
        w
      </button>
    </span>
  );
}
