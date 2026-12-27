import { createEffect, createSignal, For, Show } from 'solid-js';
import { ChevronDown, ChevronUp, Terminal, Trash2 } from 'lucide-solid';
import { runConsoleCommand, setTerminalHeight, setTerminalOpen, state } from '../lib/store.ts';
import { shortTime } from '../lib/utils.ts';

export function TerminalBar() {
  const [input, setInput] = createSignal('');
  const [history, setHistory] = createSignal<string[]>([]);
  const [histIdx, setHistIdx] = createSignal(-1);
  let logsRef: HTMLDivElement | undefined;

  createEffect(() => {
    void state.logs.length;
    if (logsRef) {
      logsRef.scrollTop = logsRef.scrollHeight;
    }
  });

  const submit = async () => {
    const cmd = input().trim();
    if (!cmd) return;
    setHistory((h) => [cmd, ...h.slice(0, 30)]);
    setHistIdx(-1);
    setInput('');
    await runConsoleCommand(cmd);
  };

  const startResize = (e: PointerEvent) => {
    e.preventDefault();
    const startY = e.clientY;
    const startH = state.terminalHeight;
    const onMove = (ev: PointerEvent) => {
      setTerminalHeight(startH + (startY - ev.clientY));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  return (
    <section
      class="terminal-bar"
      style={{ height: state.terminalOpen ? `${state.terminalHeight}px` : '28px' }}
    >
      <Show when={state.terminalOpen}>
        <div class="terminal-resizer" onPointerDown={startResize} title="Drag to resize console" />
      </Show>
      <div class="terminal-header">
        <div class="row">
          <Terminal size={12} />
          <span>Console / Harness Runner</span>
          <span class="badge">{state.logs.length}</span>
          <Show when={state.settings?.allow_shell_tool}>
            <span class="badge amber">SHELL OPT-IN</span>
          </Show>
        </div>
        <div class="row">
          <Show when={state.terminalOpen}>
            <button class="icon-btn" onClick={() => runConsoleCommand('/clear')} title="Clear console">
              <Trash2 size={12} />
            </button>
          </Show>
          <button
            class="icon-btn"
            onClick={() => setTerminalOpen(!state.terminalOpen)}
            title={state.terminalOpen ? 'Collapse console' : 'Expand console'}
          >
            {state.terminalOpen ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
          </button>
        </div>
      </div>

      <Show when={state.terminalOpen}>
        <div class="terminal-logs" ref={logsRef}>
          <For each={state.logs}>
            {(entry) => (
              <div class={`log-line log-level-${entry.level}`}>
                <span class="muted">{shortTime(entry.ts)}</span>
                <span class="badge">{entry.source}</span>
                <span>{entry.message}</span>
              </div>
            )}
          </For>
        </div>
        <div class="terminal-input-row">
          <span class="mono" style={{ color: 'var(--accent)', 'font-weight': 700 }}>&gt;</span>
          <input
            class="terminal-input"
            value={input()}
            placeholder="Type slash command (/help, /macro {{roll::2d6}}, /vars, /copy characters/bram-holloway, /prompt, /branch alt)..."
            onInput={(e) => setInput(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void submit();
              } else if (e.key === 'ArrowUp') {
                const h = history();
                if (h.length) {
                  const next = Math.min(h.length - 1, histIdx() + 1);
                  setHistIdx(next);
                  setInput(h[next]);
                }
              } else if (e.key === 'ArrowDown') {
                const next = histIdx() - 1;
                if (next < 0) {
                  setHistIdx(-1);
                  setInput('');
                } else {
                  setHistIdx(next);
                  setInput(history()[next] ?? '');
                }
              }
            }}
          />
          <button class="btn sm" onClick={submit}>Run</button>
        </div>
      </Show>
    </section>
  );
}
