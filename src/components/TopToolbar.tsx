import { For, Show } from 'solid-js';
import {
  BookOpen,
  Bot,
  Command,
  Eye,
  Feather,
  FolderPlus,
  Layers,
  Pin,
  PinOff,
  Plug,
  Settings,
  Sliders,
  Terminal,
} from 'lucide-solid';
import {
  notify,
  refreshAll,
  resetWorkspaceViewState,
  setAppMode,
  setEditorAgentOpen,
  setState,
  setTerminalOpen,
  setToolbarPinned,
  state,
} from '../lib/store.ts';
import { ipcInvoke } from '../lib/ipc.ts';

export function TopToolbar() {
  const pendingCount = () => state.proposals.filter((p) => p.status === 'pending').length;

  const switchWorkspace = async (id: string) => {
    if (id === '__new__') {
      const name = window.prompt('New workspace name:');
      if (!name?.trim()) return;
      await ipcInvoke('create_workspace', { name: name.trim() });
      resetWorkspaceViewState();
      await refreshAll();
      notify(`Created workspace "${name.trim()}"`);
      return;
    }
    await ipcInvoke('select_workspace', { id });
    resetWorkspaceViewState();
    await refreshAll();
  };

  const toggleDrawer = (target: 'cards' | 'inspector') => {
    setState('rightDrawer', state.rightDrawer === target ? null : target);
  };

  const showFloating = () => !state.toolbarPinned && state.toolbarHoverVisible;

  return (
    <>
      <Show when={!state.toolbarPinned}>
        <div
          class="toolbar-hover-zone"
          onMouseEnter={() => setState('toolbarHoverVisible', true)}
          title="Hover top edge or press Ctrl+Shift+T to reveal toolbar"
        />
      </Show>
      <div
        class={`toolbar-wrapper ${state.toolbarPinned ? '' : 'floating'} ${showFloating() ? 'visible' : ''}`}
        onMouseLeave={() => {
          if (!state.toolbarPinned) setState('toolbarHoverVisible', false);
        }}
      >
        <header class="top-toolbar">
          {/* Left: Brand + Workspace */}
          <div class="toolbar-group">
            <div class="brand-mark">
              <span
                class="brand-dot"
                style={{
                  background: state.appMode === 'creative' ? 'var(--accent)' : 'var(--text-secondary)',
                  'box-shadow': state.appMode === 'creative' ? '0 0 7px rgba(116,173,232,0.65)' : 'none',
                }}
              />
              {state.appMode === 'creative' ? 'Pointless Tavern' : 'Tavern Editor'}
            </div>

            <select
              class="tb-select"
              value={state.activeWorkspace?.id ?? ''}
              onChange={(e) => switchWorkspace(e.currentTarget.value)}
              title="Switch or create workspace folder"
            >
              <For each={state.workspaces}>
                {(ws) => <option value={ws.id}>{ws.name}</option>}
              </For>
              <option value="__new__">+ New Workspace…</option>
            </select>

            <button
              class="icon-btn"
              onClick={() => switchWorkspace('__new__')}
              title="Create new workspace"
            >
              <FolderPlus size={13} />
            </button>
          </div>

          {/* Center: single Creative toggle. On = Creative/RP mode, off = Editor mode. */}
          <div class="toolbar-group">
            <button
              type="button"
              class={`creative-toggle ${state.appMode === 'creative' ? 'on' : ''}`}
              aria-pressed={state.appMode === 'creative'}
              onClick={() => setAppMode(state.appMode === 'creative' ? 'editor' : 'creative')}
              title="Creative mode on/off (Ctrl+Shift+M). Off = Editor mode."
            >
              <Feather size={12} /> Creative
              <span class="creative-toggle-track"><span class="creative-toggle-knob" /></span>
            </button>

            {/* RP controls ONLY visible in Creative mode */}
            <Show when={state.appMode === 'creative'}>
              <button
                class={`tb-btn ${state.rightDrawer === 'cards' ? 'active' : ''}`}
                onClick={() => toggleDrawer('cards')}
                title="Toggle Cards Library Drawer"
              >
                <Layers size={12} /> Cards
              </button>
              <button
                class="tb-btn"
                onClick={() => setState('activeModal', 'lorebooks')}
                title="Workspace Lorebooks & ST World Info Import"
              >
                <BookOpen size={12} /> Lore
              </button>
              <button
                class="tb-btn"
                onClick={() => setState('activeModal', 'presets')}
                title="Prompt Presets"
              >
                <Sliders size={12} /> Presets
              </button>
              <button
                class={`tb-btn ${state.rightDrawer === 'inspector' ? 'active' : ''}`}
                onClick={() => toggleDrawer('inspector')}
                title="Toggle Inspector Drawer (Prompt, Vars, Trace, Diffs)"
              >
                <Eye size={12} /> Inspector
                <Show when={pendingCount() > 0}>
                  <span class="badge amber">{pendingCount()}</span>
                </Show>
              </button>
            </Show>
          </div>

          {/* Right: Mode-aware tools + Settings + Cmd+K + Pin */}
          <div class="toolbar-group">
            <Show when={state.appMode === 'editor'}>
              <button
                class={`tb-btn ${state.editorAgentOpen ? 'active' : ''}`}
                onClick={() => setEditorAgentOpen(!state.editorAgentOpen)}
                title="Toggle Agent / Assistant panel"
              >
                <Bot size={13} /> Agent
                <Show when={pendingCount() > 0}>
                  <span class="badge amber">{pendingCount()}</span>
                </Show>
              </button>
            </Show>

            <Show when={state.appMode === 'creative'}>
              <div class="mode-pill" title="Switch between RP Generation and Agent Tool Mode">
                <button
                  class={state.chatMode === 'rp' ? 'active-rp' : ''}
                  onClick={() => setState('chatMode', 'rp')}
                >
                  RP
                </button>
                <button
                  class={state.chatMode === 'agent' ? 'active-agent' : ''}
                  onClick={() => setState('chatMode', 'agent')}
                >
                  Agent
                </button>
              </div>
            </Show>

            <button
              class={`icon-btn ${state.terminalOpen ? 'active' : ''}`}
              style={state.terminalOpen ? { color: 'var(--accent)', background: 'var(--accent-soft)' } : {}}
              onClick={() => setTerminalOpen(!state.terminalOpen)}
              title="Toggle Console / Terminal (Ctrl+`)"
            >
              <Terminal size={13} />
            </button>

            <button
              class="tb-btn"
              onClick={() => setState('activeModal', 'connections')}
              title="Connections — all 45 SillyTavern 1.20.1 providers, profiles, API keys & model discovery"
            >
              <Plug size={12} /> {state.settings?.model.source ?? (state.settings?.model.mode === 'mock' ? 'mock' : 'api')}
            </button>

            <button
              class="tb-btn"
              onClick={() => setState('activeModal', 'palette')}
              title="Command Palette (Ctrl/Cmd+K)"
            >
              <Command size={11} /> K
            </button>

            <button
              class="icon-btn"
              onClick={() => setState('activeModal', 'settings')}
              title="Model, Vault & Permissions Settings"
            >
              <Settings size={13} />
            </button>

            <button
              class="icon-btn"
              onClick={() => setToolbarPinned(!state.toolbarPinned)}
              title={state.toolbarPinned ? 'Unpin toolbar (auto-hide on top edge)' : 'Pin toolbar'}
            >
              {state.toolbarPinned ? <Pin size={13} /> : <PinOff size={13} />}
            </button>
          </div>
        </header>
      </div>
    </>
  );
}
