import { createSignal, For, onMount } from 'solid-js';
import {
  createWorkspaceFile,
  launchSubagent,
  pinHarnessFile,
  openWorkspaceFile,
  saveActiveTab,
  setAppMode,
  setEditorAgentOpen,
  setState,
  setTerminalOpen,
  saveHarnessSettings,
  setToolbarPinned,
  state,
} from '../lib/store.ts';
import type { FileEntry } from '../types/domain.ts';

interface PaletteAction {
  id: string;
  label: string;
  group: string;
  run: () => void | Promise<void>;
}

function flattenFiles(entries: FileEntry[]): FileEntry[] {
  const out: FileEntry[] = [];
  for (const e of entries) {
    if (e.kind === 'file') out.push(e);
    if (e.children) out.push(...flattenFiles(e.children));
  }
  return out;
}

export function CommandPalette() {
  const [query, setQuery] = createSignal('');
  let inputRef: HTMLInputElement | undefined;

  onMount(() => inputRef?.focus());

  const actions = (): PaletteAction[] => {
    const base: PaletteAction[] = [
      {
        id: 'mode-toggle',
        label: state.appMode === 'editor' ? 'Switch to Creative / RP Mode' : 'Switch to Editor Mode (Hide RP UI)',
        group: 'Mode',
        run: () => setAppMode(state.appMode === 'editor' ? 'creative' : 'editor'),
      },
      {
        id: 'new-file',
        label: 'New File in Workspace…',
        group: 'File',
        run: async () => {
          const p = window.prompt('New file path:', 'notes/untitled.md');
          if (p?.trim()) await createWorkspaceFile(p.trim(), '');
        },
      },
      { id: 'save', label: 'Save Active Tab', group: 'Editor', run: () => saveActiveTab() },
      {
        id: 'agent-dock',
        label: state.editorAgentOpen ? 'Close Editor Agent Panel' : 'Open Editor Agent Panel',
        group: 'Agent',
        run: () => {
          if (state.appMode !== 'editor') setAppMode('editor');
          setEditorAgentOpen(!state.editorAgentOpen);
        },
      },
      { id: 'term', label: state.terminalOpen ? 'Collapse Console / Terminal' : 'Expand Console / Terminal', group: 'View', run: () => setTerminalOpen(!state.terminalOpen) },
      { id: 'pin', label: state.toolbarPinned ? 'Unpin Auto-Hiding Top Toolbar' : 'Pin Top Toolbar', group: 'View', run: () => setToolbarPinned(!state.toolbarPinned) },
      { id: 'connections', label: 'Open Connections (All 45 ST Providers & API Keys)', group: 'Config', run: () => setState('activeModal', 'connections') },
      // Harness — per-chat chat_history.json + per-file r/w grants
      {
        id: 'harness-auto',
        label: state.harness?.auto_select ? 'Harness: Turn OFF Auto-Pick Every Turn' : 'Harness: Turn ON Auto-Pick Every Turn',
        group: 'Harness',
        run: () => saveHarnessSettings({ auto_select: !state.harness?.auto_select }),
      },
      {
        id: 'harness-pin-active',
        label: 'Harness: Pin the Active File into Context',
        group: 'Harness',
        run: () => {
          const t = state.tabs.find((x) => x.id === state.activeTabId);
          if (t?.kind === 'file') void pinHarnessFile(t.path, true);
        },
      },
      { id: 'harness-inspector', label: 'Harness: Manage Per-File r/w Grants', group: 'Harness', run: () => setState({ rightDrawer: 'inspector', inspectorTab: 'harness' }) },
      { id: 'settings', label: 'Open Settings (Endpoint / Shell Gate)', group: 'Config', run: () => setState('activeModal', 'settings') },
    ];

    if (state.appMode === 'creative') {
      base.push(
        { id: 'cards', label: 'Toggle Cards Library Drawer', group: 'Creative', run: () => setState('rightDrawer', state.rightDrawer === 'cards' ? null : 'cards') },
        { id: 'inspector', label: 'Open Inspector Drawer', group: 'Creative', run: () => setState('rightDrawer', 'inspector') },
        { id: 'diffs', label: 'Review Agent Diffs & Approvals', group: 'Creative', run: () => setState({ rightDrawer: 'inspector', inspectorTab: 'diffs' }) },
        { id: 'subagent', label: 'New Isolated Subagent Scratch Tab', group: 'Creative', run: () => launchSubagent({ title: 'Scratch Subagent', task_prompt: 'Analyze the selected context and draft a concise artifact.', selected_text: '', message_ids: [] }) },
        { id: 'presets', label: 'Open Prompt Presets', group: 'Creative', run: () => setState('activeModal', 'presets') },
        { id: 'lorebooks', label: 'Open Lorebooks', group: 'Creative', run: () => setState('activeModal', 'lorebooks') },
        { id: 'reset-split', label: 'Reset Creative Pane Split (44% / 56%)', group: 'Creative', run: () => setState('splitRatio', 0.44) },
      );
    }

    for (const f of flattenFiles(state.files)) {
      base.push({
        id: `file:${f.path}`,
        label: `Open ${f.path}`,
        group: 'File',
        run: () => openWorkspaceFile(f.path),
      });
    }
    const q = query().trim().toLowerCase();
    return q ? base.filter((a) => a.label.toLowerCase().includes(q) || a.group.toLowerCase().includes(q)) : base;
  };

  const runAction = async (a: PaletteAction) => {
    setState('activeModal', null);
    await a.run();
  };

  return (
    <div class="modal-backdrop" onClick={() => setState('activeModal', null)}>
      <div class="modal-card" style={{ width: 'min(540px, 100%)' }} onClick={(e) => e.stopPropagation()}>
        <div class="modal-header">
          <input
            ref={inputRef}
            style={{ width: '100%', background: 'var(--bg-input)' }}
            value={query()}
            placeholder="Run command or open file…"
            onInput={(e) => setQuery(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setState('activeModal', null);
              if (e.key === 'Enter') {
                const first = actions()[0];
                if (first) void runAction(first);
              }
            }}
          />
        </div>
        <div class="modal-body" style={{ padding: '6px', gap: '2px', 'max-height': '360px' }}>
          <For each={actions()}>
            {(a) => (
              <button
                class="tree-row"
                style={{ padding: '7px 10px', 'border-radius': '6px', 'justify-content': 'space-between' }}
                onClick={() => runAction(a)}
              >
                <span>{a.label}</span>
                <span class="badge">{a.group}</span>
              </button>
            )}
          </For>
        </div>
      </div>
    </div>
  );
}
