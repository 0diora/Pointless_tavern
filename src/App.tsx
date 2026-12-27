import { onCleanup, onMount, Show } from 'solid-js';
import { X } from 'lucide-solid';
import {
  dismissContextWarning,
  refreshAll,
  saveActiveTab,
  setAppMode,
  setSplitRatio,
  setState,
  setTerminalOpen,
  state,
} from './lib/store.ts';
import { TopToolbar } from './components/TopToolbar.tsx';
import { EditorPane } from './components/EditorPane.tsx';
import { RoleplayPane } from './components/RoleplayPane.tsx';
import { ResizeDivider } from './components/ResizeDivider.tsx';
import { CardsDrawer } from './components/CardsDrawer.tsx';
import { InspectorDrawer } from './components/InspectorDrawer.tsx';
import { AgentDock } from './components/AgentDock.tsx';
import { TerminalBar } from './components/TerminalBar.tsx';
import { ZedStatusBar } from './components/ZedStatusBar.tsx';
import { CommandPalette } from './components/CommandPalette.tsx';
import { SettingsModal } from './components/SettingsModal.tsx';
import { ConnectionsModal } from './components/ConnectionsModal.tsx';
import { PresetsModal } from './components/PresetsModal.tsx';
import { LorebooksModal } from './components/LorebooksModal.tsx';
import { ButtonEditor } from './components/ButtonEditor.tsx';

export default function App() {
  let centerRef: HTMLDivElement | undefined;

  onMount(() => {
    void refreshAll();

    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setState('activeModal', state.activeModal === 'palette' ? null : 'palette');
      } else if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void saveActiveTab();
      } else if (mod && e.shiftKey && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        setAppMode(state.appMode === 'editor' ? 'creative' : 'editor');
      } else if (mod && e.key === '`') {
        e.preventDefault();
        setTerminalOpen(!state.terminalOpen);
      } else if (mod && e.shiftKey && e.key.toLowerCase() === 't') {
        e.preventDefault();
        setState('toolbarHoverVisible', !state.toolbarHoverVisible);
      } else if (e.key === 'Escape' && state.buttonEditor !== null) {
        setState('buttonEditor', null);
      } else if (e.key === 'Escape' && state.activeModal) {
        setState('activeModal', null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    onCleanup(() => window.removeEventListener('keydown', onKeyDown));
  });

  const topFlex = () => (state.splitRatio <= 0 ? '0 0 0px' : `${state.splitRatio} 1 0px`);
  const botFlex = () => (state.splitRatio >= 1 ? '0 0 0px' : `${1 - state.splitRatio} 1 0px`);

  return (
    <div class="app-shell">
      <TopToolbar />

      <Show when={state.contextWarning}>
        <div class="context-banner" role="alert">
          <strong>Context overfilled</strong>
          <span>{(state.contextWarning ?? '').replace(/^Context overfilled: /, '')}</span>
          <button class="icon-btn" onClick={dismissContextWarning} title="Dismiss">
            <X size={11} />
          </button>
        </div>
      </Show>

      <Show when={state.error}>
        <div style={{ background: 'var(--red-soft)', color: 'var(--red)', padding: '6px 12px', 'font-size': '12px' }}>
          Error: {state.error}
        </div>
      </Show>

      <div class="main-row">
        {/* EDITOR MODE: Pure Zed-like text editor + optional Agent Assistant dock (ALL RP UI hidden) */}
        <Show
          when={state.appMode === 'creative'}
          fallback={
            <>
              <main class="center-stack">
                <EditorPane />
              </main>
              <Show when={state.editorAgentOpen}>
                <AgentDock />
              </Show>
            </>
          }
        >
          {/* CREATIVE / RP MODE: Full split harness (Editor/Subagents top + RP Transcript bottom) + RP drawers */}
          <main class="center-stack" ref={centerRef}>
            <div
              class="pane-slot"
              style={{
                flex: topFlex(),
                visibility: state.splitRatio <= 0 ? 'hidden' : 'visible',
              }}
            >
              <EditorPane />
            </div>

            <ResizeDivider
              ratio={state.splitRatio}
              containerRef={() => centerRef}
              onChange={setSplitRatio}
            />

            <div
              class="pane-slot"
              style={{
                flex: botFlex(),
                visibility: state.splitRatio >= 1 ? 'hidden' : 'visible',
              }}
            >
              <RoleplayPane />
            </div>
          </main>

          <Show when={state.rightDrawer === 'cards'}>
            <CardsDrawer />
          </Show>
          <Show when={state.rightDrawer === 'inspector'}>
            <InspectorDrawer />
          </Show>
        </Show>
      </div>

      {/* Collapsible/resizable console (only shows header strip when collapsed in Creative, or tucked cleanly behind status bar in Editor when closed!) */}
      <Show when={state.terminalOpen || state.appMode === 'creative'}>
        <TerminalBar />
      </Show>

      <ZedStatusBar />

      {/* Modals & Palette */}
      <Show when={state.buttonEditor !== null}>
        <ButtonEditor target={state.buttonEditor as string} />
      </Show>
      <Show when={state.activeModal === 'palette'}>
        <CommandPalette />
      </Show>
      <Show when={state.activeModal === 'settings' && state.settings}>
        <SettingsModal />
      </Show>
      <Show when={state.activeModal === 'connections' && state.settings}>
        <ConnectionsModal />
      </Show>
      <Show when={state.activeModal === 'presets'}>
        <PresetsModal />
      </Show>
      <Show when={state.activeModal === 'lorebooks'}>
        <LorebooksModal />
      </Show>

      <Show when={state.toast}>
        <div
          style={{
            position: 'fixed',
            bottom: '34px',
            right: '16px',
            background: '#21262e',
            border: '1px solid var(--border-strong)',
            color: 'var(--text-primary)',
            padding: '6px 12px',
            'border-radius': '6px',
            'box-shadow': '0 10px 28px rgba(0,0,0,0.45)',
            'font-size': '12px',
            'z-index': 120,
          }}
        >
          {state.toast}
        </div>
      </Show>
    </div>
  );
}
