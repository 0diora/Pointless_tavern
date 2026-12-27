import { createSignal, For, Show } from 'solid-js';
import { Sparkles, X } from 'lucide-solid';
import { setEditorSkillActive, state } from '../lib/store.ts';

/**
 * Skills dock on the bottom line — editor-mode skills only (SKILL.md folders in
 * user/data/skills). Each button has its own skills, defined separately.
 */
export function SkillsDock() {
  const [open, setOpen] = createSignal(false);
  const activeCount = () => state.editorSkills.filter((s) => s.active).length;

  return (
    <div class="skills-dock">
      <Show when={open()}>
        <div class="skills-panel" role="dialog" aria-label="Editor skills">
          <div class="skills-panel-head">
            <strong>Editor skills</strong>
            <button class="icon-btn" style={{ width: '18px', height: '18px' }} onClick={() => setOpen(false)} title="Close">
              <X size={11} />
            </button>
          </div>
          <Show
            when={state.editorSkills.length}
            fallback={
              <div class="muted" style={{ 'font-size': '11px', padding: '4px 2px' }}>
                No skills found. Add a folder with a SKILL.md under user/data/skills/.
              </div>
            }
          >
            <For each={state.editorSkills}>
              {(sk) => (
                <button
                  type="button"
                  class={`skill-row ${sk.active ? 'active' : ''}`}
                  onClick={() => void setEditorSkillActive(sk.name, !sk.active)}
                  title={sk.active ? 'Click to deactivate' : 'Click to activate'}
                >
                  <span class={`skill-state ${sk.active ? 'on' : ''}`}>{sk.active ? 'ON' : 'OFF'}</span>
                  <span class="skill-text">
                    <span class="skill-name">{sk.name}</span>
                    <span class="skill-desc">{sk.description || 'No description'}</span>
                  </span>
                </button>
              )}
            </For>
          </Show>
        </div>
      </Show>
      <button
        type="button"
        class={`status-item skills-tab ${open() ? 'open' : ''}`}
        onClick={() => setOpen(!open())}
        title="Editor skills — activate or deactivate (OpenCode / Claude Code style SKILL.md)"
      >
        <Sparkles size={11} style={{ color: 'var(--purple)' }} />
        Skills{activeCount() > 0 ? ` · ${activeCount()}` : ''}
      </button>
    </div>
  );
}
