import { createSignal, For, Show } from 'solid-js';
import { ArrowDown, ArrowUp, Save, X } from 'lucide-solid';
import type { PromptPreset } from '../types/domain.ts';
import { ipcInvoke } from '../lib/ipc.ts';
import { notify, refreshAll, setState, state } from '../lib/store.ts';

export function PresetsModal() {
  const initial = () =>
    state.presets.find((p) => p.id === state.activeWorkspace?.active_preset) ?? state.presets[0];
  const [selected, setSelected] = createSignal<PromptPreset | null>(
    initial() ? JSON.parse(JSON.stringify(initial())) : null,
  );

  const moveBlock = (idx: number, dir: -1 | 1) => {
    const cur = selected();
    if (!cur) return;
    const target = idx + dir;
    if (target < 0 || target >= cur.blocks.length) return;
    const blocks = [...cur.blocks];
    const [item] = blocks.splice(idx, 1);
    blocks.splice(target, 0, item);
    blocks.forEach((b, i) => (b.order = i));
    setSelected({ ...cur, blocks });
  };

  const toggleBlock = (idx: number) => {
    const cur = selected();
    if (!cur) return;
    const blocks = cur.blocks.map((b, i) => (i === idx ? { ...b, enabled: !b.enabled } : b));
    setSelected({ ...cur, blocks });
  };

  const save = async () => {
    const cur = selected();
    if (!cur) return;
    await ipcInvoke('save_preset', { preset: cur });
    await ipcInvoke('save_workspace_config', { patch: { active_preset: cur.id } });
    await refreshAll();
    setState('activeModal', null);
    notify(`Saved & activated preset "${cur.name}"`);
  };

  return (
    <div class="modal-backdrop" onClick={() => setState('activeModal', null)}>
      <div class="modal-card" onClick={(e) => e.stopPropagation()}>
        <div class="modal-header">
          <span>Prompt Presets (ST-Compatible Ordering)</span>
          <button class="icon-btn" onClick={() => setState('activeModal', null)}>
            <X size={15} />
          </button>
        </div>

        <div class="modal-body">
          <div class="row">
            <select
              style={{ flex: 1 }}
              value={selected()?.id ?? ''}
              onChange={(e) => {
                const found = state.presets.find((p) => p.id === e.currentTarget.value);
                if (found) setSelected(JSON.parse(JSON.stringify(found)));
              }}
            >
              <For each={state.presets}>{(p) => <option value={p.id}>{p.name}</option>}</For>
            </select>
          </div>

          <Show when={selected()}>
            {(p) => (
              <>
                <div style={{ display: 'grid', 'grid-template-columns': 'repeat(4, 1fr)', gap: '8px' }}>
                  <div class="field">
                    <label>Temp</label>
                    <input
                      type="number"
                      step="0.05"
                      value={p().temperature}
                      onInput={(e) => {
                        const v = Number.parseFloat(e.currentTarget.value);
                        if (!Number.isNaN(v)) setSelected({ ...p(), temperature: v });
                      }}
                    />
                  </div>
                  <div class="field">
                    <label>Top P</label>
                    <input
                      type="number"
                      step="0.05"
                      value={p().top_p}
                      onInput={(e) => {
                        const v = Number.parseFloat(e.currentTarget.value);
                        if (!Number.isNaN(v)) setSelected({ ...p(), top_p: v });
                      }}
                    />
                  </div>
                  <div class="field">
                    <label>Max Context</label>
                    <input
                      type="number"
                      value={p().max_context_tokens}
                      onInput={(e) => {
                        const v = Number.parseInt(e.currentTarget.value, 10);
                        if (!Number.isNaN(v) && v > 0) setSelected({ ...p(), max_context_tokens: v });
                      }}
                    />
                  </div>
                  <div class="field">
                    <label>Max Response</label>
                    <input
                      type="number"
                      value={p().max_response_tokens}
                      onInput={(e) => {
                        const v = Number.parseInt(e.currentTarget.value, 10);
                        if (!Number.isNaN(v) && v > 0) setSelected({ ...p(), max_response_tokens: v });
                      }}
                    />
                  </div>
                </div>

                <For each={p().blocks}>
                  {(blk, idx) => (
                    <div class="section-card" style={{ padding: '7px' }}>
                      <div class="space-between">
                        <label class="row" style={{ cursor: 'pointer' }}>
                          <input type="checkbox" checked={blk.enabled} onChange={() => toggleBlock(idx())} />
                          <strong style={{ 'font-size': '12px' }}>{blk.label}</strong>
                          <span class="badge mono">{blk.kind}</span>
                        </label>
                        <div class="row">
                          <button class="icon-btn" onClick={() => moveBlock(idx(), -1)}>
                            <ArrowUp size={12} />
                          </button>
                          <button class="icon-btn" onClick={() => moveBlock(idx(), 1)}>
                            <ArrowDown size={12} />
                          </button>
                        </div>
                      </div>
                      <Show when={blk.content !== undefined}>
                        <textarea
                          class="mono"
                          rows={2}
                          style={{ 'font-size': '11px' }}
                          value={blk.content ?? ''}
                          onInput={(e) => {
                            const val = e.currentTarget.value;
                            const blocks = p().blocks.map((b, i) => (i === idx() ? { ...b, content: val } : b));
                            setSelected({ ...p(), blocks });
                          }}
                        />
                      </Show>
                    </div>
                  )}
                </For>
              </>
            )}
          </Show>
        </div>

        <div class="modal-footer">
          <button class="btn" onClick={() => setState('activeModal', null)}>Cancel</button>
          <button class="btn primary" onClick={save}>
            <Save size={12} /> Save &amp; Use Preset
          </button>
        </div>
      </div>
    </div>
  );
}
