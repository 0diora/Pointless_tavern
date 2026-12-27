import { For, Show } from 'solid-js';
import {
  ArrowDown,
  ArrowUp,
  Download,
  Plus,
  Save,
  Trash2,
} from 'lucide-solid';
import type { CardManifest, CardSection, PromptRole, SectionType } from '../types/domain.ts';
import { ipcInvoke } from '../lib/ipc.ts';
import { notify } from '../lib/store.ts';
import { downloadJson } from '../lib/utils.ts';

const SECTION_TYPES: SectionType[] = [
  'markdown',
  'tags',
  'image',
  'chat_examples',
  'json',
  'yaml',
  'file',
  'html',
];

const PROMPT_ROLES: PromptRole[] = [
  'description',
  'personality',
  'style',
  'greeting',
  'scenario',
  'system_override',
  'post_history',
  'depth_note',
  'examples',
  'notes',
  'lore',
  'custom',
];

export function CardEditor(props: {
  card: CardManifest;
  source: 'library' | 'workspace';
  dirty: boolean;
  onChange: (next: CardManifest) => void;
  onSave: () => void;
}) {
  const updateField = <K extends keyof CardManifest>(key: K, value: CardManifest[K]) => {
    props.onChange({ ...props.card, [key]: value });
  };

  const updateSection = (idx: number, patch: Partial<CardSection>) => {
    const sections = props.card.sections.map((s, i) => (i === idx ? { ...s, ...patch } : s));
    props.onChange({ ...props.card, sections });
  };

  const updatePrompt = (idx: number, patch: Partial<NonNullable<CardSection['prompt']>>) => {
    const s = props.card.sections[idx];
    const nextPrompt = {
      include_in_prompt: false,
      priority: 50,
      ...(s.prompt ?? {}),
      ...patch,
    };
    updateSection(idx, { prompt: nextPrompt });
  };

  const addSection = (type: SectionType = 'markdown') => {
    const next: CardSection = {
      id: `sec_${Date.now().toString(36)}`,
      title: `New ${type} section`,
      type,
      content: type === 'json' ? '{\n  \n}' : type === 'html' ? '<div style="color:#d4dce8;font-family:monospace">Hello widget</div>' : '',
      prompt: { include_in_prompt: false, priority: 50, role: 'custom' },
    };
    props.onChange({ ...props.card, sections: [...props.card.sections, next] });
  };

  const moveSection = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= props.card.sections.length) return;
    const arr = [...props.card.sections];
    const [item] = arr.splice(idx, 1);
    arr.splice(target, 0, item);
    props.onChange({ ...props.card, sections: arr });
  };

  const removeSection = (idx: number) => {
    const arr = props.card.sections.filter((_, i) => i !== idx);
    props.onChange({ ...props.card, sections: arr });
  };

  const exportStV2 = async () => {
    const res = await ipcInvoke<{ payload: Record<string, unknown>; warnings: string[] }>('export_st_card', {
      category: props.card.category,
      id: props.card.id,
      source: props.source,
    });
    downloadJson(`${props.card.id}.st-v2.json`, res.payload);
    if (res.warnings.length) notify(`Exported with ${res.warnings.length} warning(s) — see Console`);
    else notify(`Exported ${props.card.name} as ST v2 JSON`);
  };

  return (
    <div class="card-editor">
      <div class="space-between wrap">
        <div class="row wrap">
          <span class={`badge ${props.source === 'workspace' ? 'green' : 'blue'}`}>
            {props.source === 'workspace' ? 'WORKSPACE COPY' : 'LIBRARY SOURCE'}
          </span>
          <span class="badge mono">{props.card.category}/{props.card.id}</span>
          <Show when={props.dirty}>
            <span class="badge amber">UNSAVED</span>
          </Show>
        </div>
        <div class="row">
          <button class="btn sm" onClick={exportStV2} title="Export back to SillyTavern Character v2 JSON">
            <Download size={12} /> Export ST v2
          </button>
          <button class="btn sm primary" onClick={props.onSave}>
            <Save size={12} /> Save Card
          </button>
        </div>
      </div>

      {/* Tiny fixed manifest */}
      <div class="section-card">
        <div style={{ display: 'grid', 'grid-template-columns': '1fr 120px 100px', gap: '8px' }}>
          <div class="field">
            <label>Name</label>
            <input
              value={props.card.name}
              onInput={(e) => updateField('name', e.currentTarget.value)}
            />
          </div>
          <div class="field">
            <label>Category Folder (locked)</label>
            <input
              value={props.card.category}
              readOnly
              title="Category folder determines disk path; duplicate card to move across categories."
              style={{ opacity: 0.72, cursor: 'not-allowed' }}
            />
          </div>
          <div class="field">
            <label>Version</label>
            <input
              value={props.card.version ?? '1.0.0'}
              onInput={(e) => updateField('version', e.currentTarget.value)}
            />
          </div>
        </div>
        <div class="field">
          <label>Tags (comma-separated)</label>
          <input
            value={(props.card.tags ?? []).join(', ')}
            onInput={(e) =>
              updateField(
                'tags',
                e.currentTarget.value
                  .split(',')
                  .map((t) => t.trim())
                  .filter(Boolean),
              )
            }
          />
        </div>
      </div>

      {/* Arbitrary Universal Sections */}
      <div class="space-between">
        <span style={{ 'font-weight': 650, 'font-size': '12px', color: 'var(--text-secondary)' }}>
          SECTIONS ({props.card.sections.length}) — free-form, reorderable
        </span>
        <div class="row">
          <button class="btn sm" onClick={() => addSection('markdown')}>
            <Plus size={11} /> Section
          </button>
          <button class="btn sm" onClick={() => addSection('json')}>
            + JSON
          </button>
          <button class="btn sm" onClick={() => addSection('html')}>
            + HTML Widget
          </button>
        </div>
      </div>

      <For each={props.card.sections}>
        {(sec, idx) => (
          <div class="section-card">
            <div class="section-head">
              <input
                style={{ flex: 1, 'min-width': '140px', 'font-weight': 600 }}
                value={sec.title}
                onInput={(e) => updateSection(idx(), { title: e.currentTarget.value })}
                placeholder="Section title"
              />
              <select
                value={sec.type}
                onChange={(e) => updateSection(idx(), { type: e.currentTarget.value as SectionType })}
              >
                <For each={SECTION_TYPES}>{(t) => <option value={t}>{t}</option>}</For>
              </select>
              <Show when={sec.file}>
                <span class="badge mono" title="Synced with separate file inside card folder">{sec.file}</span>
              </Show>
              <button class="icon-btn" onClick={() => moveSection(idx(), -1)} title="Move up">
                <ArrowUp size={13} />
              </button>
              <button class="icon-btn" onClick={() => moveSection(idx(), 1)} title="Move down">
                <ArrowDown size={13} />
              </button>
              <button class="icon-btn danger" onClick={() => removeSection(idx())} title="Delete section">
                <Trash2 size={13} />
              </button>
            </div>

            <div class="section-prompt-row">
              <label class="row" style={{ cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={Boolean(sec.prompt?.include_in_prompt)}
                  onChange={(e) => updatePrompt(idx(), { include_in_prompt: e.currentTarget.checked })}
                />
                <span>Include in prompt</span>
              </label>
              <label class="row">
                <span>Role:</span>
                <select
                  style={{ padding: '2px 5px', 'font-size': '11px' }}
                  value={sec.prompt?.role ?? 'custom'}
                  onChange={(e) => updatePrompt(idx(), { role: e.currentTarget.value as PromptRole })}
                >
                  <For each={PROMPT_ROLES}>{(r) => <option value={r}>{r}</option>}</For>
                </select>
              </label>
              <label class="row">
                <span>Priority:</span>
                <input
                  type="number"
                  style={{ width: '58px', padding: '2px 5px', 'font-size': '11px' }}
                  value={sec.prompt?.priority ?? 50}
                  onInput={(e) => updatePrompt(idx(), { priority: Number(e.currentTarget.value) || 0 })}
                />
              </label>
              <label class="row" style={{ flex: 1, 'min-width': '130px' }}>
                <span>Keywords:</span>
                <input
                  style={{ flex: 1, padding: '2px 5px', 'font-size': '11px' }}
                  placeholder="always if blank"
                  value={(sec.prompt?.activation?.keywords ?? []).join(', ')}
                  onInput={(e) => {
                    const kw = e.currentTarget.value
                      .split(',')
                      .map((k) => k.trim())
                      .filter(Boolean);
                    updatePrompt(idx(), {
                      activation: { always: kw.length === 0, keywords: kw },
                    });
                  }}
                />
              </label>
            </div>

            <textarea
              class="mono"
              rows={sec.type === 'json' || sec.type === 'html' ? 5 : 4}
              style={{ width: '100%', 'font-size': '12px', resize: 'vertical' }}
              value={sec.content}
              onInput={(e) => updateSection(idx(), { content: e.currentTarget.value })}
              placeholder={`Content for ${sec.title} (supports ST Macros 2.0 like {{char}}, {{user}}, {{if ...}})`}
            />

            <Show when={sec.type === 'html' && sec.content.trim()}>
              <div style={{ border: '1px solid var(--border)', 'border-radius': '6px', overflow: 'hidden' }}>
                <div style={{ padding: '3px 8px', background: 'var(--bg-elevated)', 'font-size': '10.5px', color: 'var(--text-muted)' }}>
                  Sandboxed HTML Preview (allow-scripts only · no same-origin)
                </div>
                <iframe
                  sandbox="allow-scripts"
                  srcdoc={sec.content}
                  style={{ width: '100%', height: '86px', border: 'none', background: '#0e1117' }}
                />
              </div>
            </Show>
          </div>
        )}
      </For>
    </div>
  );
}
