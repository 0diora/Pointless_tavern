import { For, Show } from 'solid-js';
import { Plus, Settings } from 'lucide-solid';
import { runWorkflowButton, setState, state } from '../lib/store.ts';

/**
 * Row of workflow buttons above the composer. Each press runs that button with the
 * composer text as its input. "+ Button" creates a new one; the gear edits it.
 */
export function ButtonBar(props: { input: () => string }) {
  return (
    <div class="button-bar">
      <For each={state.buttons}>
        {(b) => (
          <span class={`wf-btn ${state.runningButtonId === b.id ? 'running' : ''}`}>
            <button
              type="button"
              class="wf-run"
              disabled={!!state.runningButtonId}
              title={`Run "${b.label}" with the text box as input. ${
                b.roleplay_output ? 'Output goes to the roleplay field.' : 'Output stays in this button’s history file.'
              }`}
              onClick={() => void runWorkflowButton(b.id, props.input())}
            >
              {state.runningButtonId === b.id ? '…' : '▶'} {b.label}
              <Show when={b.roleplay_output}>
                <span class="wf-rp" title="Roleplay switch on">RP</span>
              </Show>
            </button>
            <button
              type="button"
              class="wf-edit"
              title={`Edit "${b.label}" (prompt, files, switches)`}
              onClick={() => setState('buttonEditor', b.id)}
            >
              <Settings size={10} />
            </button>
          </span>
        )}
      </For>
      <button
        type="button"
        class="wf-add"
        title="Create a new workflow button"
        onClick={() => setState('buttonEditor', 'new')}
      >
        <Plus size={11} /> Button
      </button>
    </div>
  );
}
