import { createSignal, For, Show } from 'solid-js';
import { Download, Plus, Upload, X } from 'lucide-solid';
import type { Lorebook } from '../types/domain.ts';
import { ipcInvoke } from '../lib/ipc.ts';
import { notify, refreshWorkspaceData, setState, state } from '../lib/store.ts';
import { downloadJson } from '../lib/utils.ts';

export function LorebooksModal() {
  const [selectedId, setSelectedId] = createSignal(state.lorebooks[0]?.id ?? '');
  let importRef: HTMLInputElement | undefined;

  const book = () => state.lorebooks.find((b) => b.id === selectedId()) ?? state.lorebooks[0];

  const importStLore = async (e: Event) => {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    try {
      const raw = JSON.parse(await file.text()) as Record<string, unknown>;
      const rep = await ipcInvoke<{ item: Lorebook; warnings: string[] }>('import_st_lorebook', {
        raw,
        name: file.name.replace(/\.json$/i, ''),
      });
      await refreshWorkspaceData();
      setSelectedId(rep.item.id);
      notify(`Imported lorebook "${rep.item.name}" (${rep.item.entries.length} entries)`);
    } catch (err) {
      notify(`Lorebook import failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const addEntry = async () => {
    const cur = book();
    if (!cur) return;
    const comment = window.prompt('Lore entry title / comment:');
    if (!comment?.trim()) return;
    const keys = (window.prompt('Trigger keys (comma-separated):', comment.toLowerCase()) ?? '')
      .split(',')
      .map((k) => k.trim())
      .filter(Boolean);
    const content = window.prompt('Lore content:') ?? '';
    const next: Lorebook = {
      ...cur,
      entries: [
        ...cur.entries,
        {
          id: `lore_${Date.now().toString(36)}`,
          comment: comment.trim(),
          keys,
          content,
          enabled: true,
          constant: false,
          insertion_order: 80,
          position: 'before_char',
        },
      ],
    };
    await ipcInvoke('save_lorebook', { book: next });
    await refreshWorkspaceData();
    notify(`Added lore entry "${comment.trim()}"`);
  };

  const exportLore = async () => {
    const cur = book();
    if (!cur) return;
    const payload = await ipcInvoke<Record<string, unknown>>('export_st_lorebook', { id: cur.id });
    downloadJson(`${cur.id}.st-worldinfo.json`, payload);
    notify(`Exported ${cur.name} as ST World Info JSON`);
  };

  return (
    <div class="modal-backdrop" onClick={() => setState('activeModal', null)}>
      <div class="modal-card" onClick={(e) => e.stopPropagation()}>
        <div class="modal-header">
          <span>Workspace Lorebooks (ST World Info Compatible)</span>
          <button class="icon-btn" onClick={() => setState('activeModal', null)}>
            <X size={15} />
          </button>
        </div>
        <div class="modal-body">
          <div class="row wrap">
            <select style={{ flex: 1 }} value={book()?.id ?? ''} onChange={(e) => setSelectedId(e.currentTarget.value)}>
              <For each={state.lorebooks}>{(b) => <option value={b.id}>{b.name} ({b.entries.length})</option>}</For>
            </select>
            <button class="btn sm" onClick={addEntry}>
              <Plus size={12} /> Entry
            </button>
            <button class="btn sm" onClick={() => importRef?.click()}>
              <Upload size={12} /> Import ST JSON
            </button>
            <input ref={importRef} type="file" accept=".json" style={{ display: 'none' }} onChange={importStLore} />
            <button class="btn sm" onClick={exportLore}>
              <Download size={12} /> Export
            </button>
          </div>

          <Show when={book()} fallback={<div class="empty-state">No lorebooks in workspace yet.</div>}>
            {(b) => (
              <For each={b().entries}>
                {(en) => (
                  <div class="section-card" style={{ padding: '8px' }}>
                    <div class="space-between">
                      <strong>{en.comment}</strong>
                      <div class="row">
                        <Show when={en.constant}><span class="badge blue">always</span></Show>
                        <span class="badge">{en.position ?? 'before_char'}</span>
                        <span class={`badge ${en.enabled ? 'green' : 'red'}`}>{en.enabled ? 'on' : 'off'}</span>
                      </div>
                    </div>
                    <div class="row wrap" style={{ gap: '3px' }}>
                      <For each={en.keys}>{(k) => <span class="badge">{k}</span>}</For>
                    </div>
                    <div style={{ 'font-size': '12px', color: 'var(--text-secondary)', 'white-space': 'pre-wrap' }}>
                      {en.content}
                    </div>
                  </div>
                )}
              </For>
            )}
          </Show>
        </div>
        <div class="modal-footer">
          <button class="btn" onClick={() => setState('activeModal', null)}>Close</button>
        </div>
      </div>
    </div>
  );
}
