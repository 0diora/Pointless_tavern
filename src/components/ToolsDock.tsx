import { createSignal, For, Show } from 'solid-js';
import { Wrench, Plus, X, Trash2 } from 'lucide-solid';
import { deleteTool, saveToolText, setEditorToolActive, state } from '../lib/store.ts';

const EXAMPLE = `{
  "type": "function",
  "function": {
    "name": "get_weather",
    "description": "Get the current weather for a city",
    "parameters": {
      "type": "object",
      "properties": { "city": { "type": "string" } },
      "required": ["city"]
    }
  }
}`;

/**
 * Tools dock on the bottom line, next to Skills. Global tools are OpenAI-style
 * function definitions; the on/off switch applies to the editor agent.
 * Buttons pick their own tools in the button editor.
 */
export function ToolsDock() {
  const [open, setOpen] = createSignal(false);
  const [editing, setEditing] = createSignal(false);
  const [text, setText] = createSignal(EXAMPLE);
  const [error, setError] = createSignal<string | null>(null);
  const activeCount = () => state.tools.filter((t) => t.editor_active).length;

  async function submit() {
    const err = await saveToolText(text());
    if (err) setError(err);
    else {
      setError(null);
      setEditing(false);
    }
  }

  return (
    <div class="skills-dock tools-dock">
      <Show when={open()}>
        <div class="skills-panel" role="dialog" aria-label="Tools">
          <div class="skills-panel-head">
            <strong>Tools</strong>
            <div style={{ display: 'flex', gap: '4px' }}>
              <button
                class="icon-btn"
                style={{ width: '18px', height: '18px' }}
                onClick={() => {
                  setText(EXAMPLE);
                  setError(null);
                  setEditing(true);
                }}
                title="Add a tool (OpenAI-style JSON)"
              >
                <Plus size={11} />
              </button>
              <button class="icon-btn" style={{ width: '18px', height: '18px' }} onClick={() => setOpen(false)} title="Close">
                <X size={11} />
              </button>
            </div>
          </div>
          <Show
            when={state.tools.length}
            fallback={<div class="muted" style={{ 'font-size': '11px', padding: '4px 2px' }}>No tools yet. Press + to add one.</div>}
          >
            <For each={state.tools}>
              {(tool) => (
                <div class={`skill-row ${tool.editor_active ? 'active' : ''}`} style={{ display: 'flex', 'align-items': 'center' }}>
                  <button
                    type="button"
                    class={`skill-state ${tool.editor_active ? 'on' : ''}`}
                    style={{ border: 'none', cursor: 'pointer', background: 'transparent' }}
                    onClick={() => void setEditorToolActive(tool.name, !tool.editor_active)}
                    title={tool.editor_active ? 'Click to turn off for the editor' : 'Click to turn on for the editor'}
                  >
                    {tool.editor_active ? 'ON' : 'OFF'}
                  </button>
                  <span class="skill-text" style={{ flex: 1 }}>
                    <span class="skill-name">{tool.name}</span>
                    <span class="skill-desc">{tool.description}</span>
                  </span>
                  <button
                    type="button"
                    class="icon-btn"
                    style={{ width: '18px', height: '18px' }}
                    title="Delete tool (also removes it from buttons)"
                    onClick={() => {
                      if (window.confirm(`Delete tool "${tool.name}"? It will also be removed from every button.`)) void deleteTool(tool.name);
                    }}
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
              )}
            </For>
          </Show>
        </div>
      </Show>

      <Show when={editing()}>
        <div class="modal-backdrop" onClick={() => setEditing(false)}>
          <div
            class="tool-window"
            role="dialog"
            aria-label="New tool"
            onClick={(e) => e.stopPropagation()}
            style={{
              width: 'min(640px, 96vw)',
              background: '#1e1f22',
              color: '#e6e6e6',
              border: '1px solid #3a3b40',
              'border-radius': '8px',
              padding: '12px',
              display: 'flex',
              'flex-direction': 'column',
              gap: '8px',
              'box-shadow': '0 12px 40px rgba(0,0,0,0.6)',
            }}
          >
            <div style={{ display: 'flex', 'justify-content': 'space-between', 'align-items': 'center' }}>
              <strong>New tool — OpenAI function definition</strong>
              <button class="icon-btn" style={{ width: '18px', height: '18px' }} onClick={() => setEditing(false)} title="Close">
                <X size={11} />
              </button>
            </div>
            <textarea
              value={text()}
              spellcheck={false}
              onInput={(e) => setText(e.currentTarget.value)}
              style={{
                'min-height': '320px',
                background: '#111214',
                color: '#e6e6e6',
                border: '1px solid #3a3b40',
                'border-radius': '6px',
                padding: '10px',
                'font-family': 'var(--mono, ui-monospace, monospace)',
                'font-size': '12px',
                resize: 'vertical',
              }}
            />
            <Show when={error()}>
              <div style={{ color: '#ff8a80', 'font-size': '12px' }}>{error()}</div>
            </Show>
            <div style={{ display: 'flex', 'justify-content': 'flex-end', gap: '8px' }}>
              <button class="btn" onClick={() => setEditing(false)}>Cancel</button>
              <button class="btn primary" onClick={() => void submit()}>Save tool</button>
            </div>
          </div>
        </div>
      </Show>

      <button
        type="button"
        class={`status-item skills-tab ${open() ? 'open' : ''}`}
        onClick={() => setOpen(!open())}
        title="Tools — on/off for the editor. Press + to write an OpenAI-style function definition."
      >
        <Wrench size={11} style={{ color: 'var(--accent, #7aa2f7)' }} />
        Tools{activeCount() > 0 ? ` · ${activeCount()}` : ''}
      </button>
    </div>
  );
}
