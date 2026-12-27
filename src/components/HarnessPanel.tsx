import { createSignal, Show } from 'solid-js';
import { ChevronDown, ChevronRight, History, Lock, Pin } from 'lucide-solid';
import { notify, pinHarnessFile, state } from '../lib/store.ts';

/**
 * Harness summary for the open chat. The chat's chat_history.json and every per-file
 * r/w grant are ordinary rows in the project tree; skills (like auto-pick) live in the
 * Skills dock at the bottom line.
 */
export function HarnessPanel() {
  const [open, setOpen] = createSignal(true);
  const h = () => state.harness;

  return (
    <div class="harness-panel">
      <div class="harness-head">
        <button class="harness-toggle" onClick={() => setOpen(!open())} title="Toggle harness panel">
          {open() ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
          <History size={11} style={{ color: 'var(--accent)' }} />
          <span class="harness-title">HARNESS</span>
        </button>
      </div>

      <Show when={open()}>
        <Show when={h()} fallback={<div class="harness-empty">No harness yet — open a workspace file.</div>}>
          {(hx) => (
            <>
              <div class="harness-chips">
                <span class="hchip" title="files with r granted">{hx().stats.files_readable} readable</span>
                <span class="hchip" title="files with w granted">{hx().stats.files_writable} writable</span>
                <Show when={hx().stats.files_hidden > 0}>
                  <span class="hchip bad" title="files with no access at all">
                    <Lock size={8} /> {hx().stats.files_hidden}
                  </span>
                </Show>
              </div>
              <Show when={hx().files.some((f) => f.pinned)}>
                <div class="harness-foot">
                  <button
                    class="harness-link"
                    title="Unpin everything"
                    onClick={() => {
                      for (const f of hx().files.filter((x) => x.pinned)) void pinHarnessFile(f.path, false);
                      notify('Unpinned all harness files');
                    }}
                  >
                    <Pin size={8} /> unpin all
                  </button>
                </div>
              </Show>
            </>
          )}
        </Show>
      </Show>
    </div>
  );
}
