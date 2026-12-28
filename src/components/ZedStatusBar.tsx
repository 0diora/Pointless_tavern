import { Show } from 'solid-js';
import { Folder, GitBranch, Terminal } from 'lucide-solid';
import { setAppMode, setEditorAgentOpen, setState, setTerminalOpen, state } from '../lib/store.ts';
import { SkillsDock } from './SkillsDock.tsx';
import { ToolsDock } from './ToolsDock.tsx';

export function ZedStatusBar() {
  const activeTab = () => state.tabs.find((t) => t.id === state.activeTabId);
  const pendingDiffs = () => state.proposals.filter((p) => p.status === 'pending').length;

  const fileExtLabel = () => {
    const t = activeTab();
    if (!t) return 'Plain';
    if (t.kind === 'card') return 'Card';
    if (t.kind === 'subagent') return 'Subagent';
    const ext = t.path.split('.').pop()?.toLowerCase() ?? '';
    const map: Record<string, string> = {
      md: 'Markdown',
      json: 'JSON',
      jsonl: 'JSONL',
      yaml: 'YAML',
      yml: 'YAML',
      ts: 'TypeScript',
      tsx: 'TSX',
      js: 'JavaScript',
      rs: 'Rust',
      css: 'CSS',
      html: 'HTML',
      svg: 'SVG',
      txt: 'Text',
    };
    return map[ext] ?? (ext.toUpperCase() || 'Text');
  };

  return (
    <footer class="zed-statusbar">
      <div class="row" style={{ gap: '4px' }}>
        <button
          class="status-item mono"
          style={{
            'font-weight': 700,
            color: state.appMode === 'creative' ? 'var(--accent)' : 'var(--text-primary)',
          }}
          onClick={() => setAppMode(state.appMode === 'editor' ? 'creative' : 'editor')}
          title="Click or press Ctrl/Cmd+Shift+M to switch Editor ↔ Creative mode"
        >
          {state.appMode === 'editor' ? 'EDITOR' : 'CREATIVE'}
        </button>

        <span class="status-item">
          <Folder size={11} />
          {state.activeWorkspace?.name ?? 'no workspace'}
        </span>

        <Show when={state.appMode === 'creative' && state.transcript}>
          {(tr) => (
            <span class="status-item mono">
              <GitBranch size={11} />
              {tr().active_branch_id}
            </span>
          )}
        </Show>

        <Show when={pendingDiffs() > 0}>
          <button
            class="status-item"
            style={{ color: 'var(--amber)' }}
            onClick={() => {
              if (state.appMode === 'editor') setEditorAgentOpen(true);
              else setState({ rightDrawer: 'inspector', inspectorTab: 'diffs' });
            }}
          >
            ● {pendingDiffs()} pending diff{pendingDiffs() > 1 ? 's' : ''}
          </button>
        </Show>
      </div>

      <div class="row" style={{ gap: '4px' }}>
        <SkillsDock />
        <ToolsDock />
        <Show when={activeTab()?.kind === 'file'}>
          <span class="status-item mono">
            Ln {state.cursorInfo.line}, Col {state.cursorInfo.col}
          </span>
          <span class="status-item muted">
            {state.cursorInfo.words}w
          </span>
        </Show>

        <span class="status-item mono">{fileExtLabel()}</span>
        <span class="status-item muted">UTF-8</span>

        <button
          class="status-item mono"
          onClick={() => setState('activeModal', 'settings')}
          title="Model gateway settings"
        >
          {state.settings?.model.mode === 'mock' ? 'mock-llm' : state.settings?.model.model || 'api'}
        </button>

        <Show when={state.settings?.allow_shell_tool}>
          <span class="status-item" style={{ color: 'var(--amber)', 'font-weight': 600 }}>
            SHELL ON
          </span>
        </Show>

        <button
          class="status-item"
          onClick={() => setTerminalOpen(!state.terminalOpen)}
          title="Toggle Console / Terminal (Ctrl+`)"
        >
          <Terminal size={11} />
        </button>
      </div>
    </footer>
  );
}
