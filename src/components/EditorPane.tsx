import { createEffect, createSignal, For, Show } from 'solid-js';
import {
  Bot,
  ChevronDown,
  ChevronRight,
  FileCode2,
  FileJson,
  FilePlus,
  FileText,
  Folder,
  PanelLeft,
  Save,
  Sparkles,
  Trash2,
  X,
} from 'lucide-solid';
import type { FileEntry } from '../types/domain.ts';
import {
  closeTab,
  createWorkspaceFile,
  deleteWorkspaceFile,
  launchSubagent,
  openWorkspaceFile,
  saveActiveTab,
  setEditorAgentOpen,
  setState,
  state,
  toggleFileSidebar,
  type EditorTab,
} from '../lib/store.ts';
import { CardEditor } from './CardEditor.tsx';
import { HarnessPanel } from './HarnessPanel.tsx';
import { SubagentTab } from './SubagentTab.tsx';

function fileIcon(name: string) {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'json' || ext === 'jsonl') return <FileJson size={12} style={{ 'flex-shrink': 0, color: '#e2b86b' }} />;
  if (ext === 'md' || ext === 'txt') return <FileText size={12} style={{ 'flex-shrink': 0, color: 'var(--accent)' }} />;
  return <FileCode2 size={12} style={{ 'flex-shrink': 0, color: '#98c379' }} />;
}

function FileTreeNode(props: { entry: FileEntry; depth: number }) {
  const [expanded, setExpanded] = createSignal(
    props.depth < 1 || ['notes', 'characters', 'lorebooks'].includes(props.entry.name),
  );

  const isActive = () =>
    state.tabs.some(
      (t) => t.id === state.activeTabId && t.kind === 'file' && t.path === props.entry.path,
    );

  const onDelete = async (e: MouseEvent) => {
    e.stopPropagation();
    if (!window.confirm(`Delete "${props.entry.path}" from workspace?`)) return;
    await deleteWorkspaceFile(props.entry.path);
  };

  return (
    <>
      <div class="tree-row-wrap">
        <button
          class={`tree-row ${isActive() ? 'active' : ''}`}
          style={{ 'padding-left': `${8 + props.depth * 12}px`, flex: 1, 'min-width': 0 }}
          onClick={() => {
            if (props.entry.kind === 'dir') setExpanded(!expanded());
            else void openWorkspaceFile(props.entry.path);
          }}
        >
          <Show when={props.entry.kind === 'dir'} fallback={fileIcon(props.entry.name)}>
            {expanded() ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
            <Folder size={12} style={{ 'flex-shrink': 0, color: '#8ea4c2' }} />
          </Show>
          <span style={{ overflow: 'hidden', 'text-overflow': 'ellipsis' }}>{props.entry.name}</span>
        </button>
        <button class="icon-btn tree-del-btn" onClick={onDelete} title={`Delete ${props.entry.name}`}>
          <Trash2 size={10} />
        </button>
      </div>
      <Show when={props.entry.kind === 'dir' && expanded() && props.entry.children}>
        <For each={props.entry.children}>
          {(child) => <FileTreeNode entry={child} depth={props.depth + 1} />}
        </For>
      </Show>
    </>
  );
}

function EditorSurfaceWithGutter(props: { tab: Extract<EditorTab, { kind: 'file' }> }) {
  let gutterRef: HTMLDivElement | undefined;
  let textareaRef: HTMLTextAreaElement | undefined;
  const [activeLine, setActiveLine] = createSignal(1);

  const lineCount = () => Math.max(1, props.tab.content.split(/\r?\n/).length);
  const lineNumbers = () => Array.from({ length: lineCount() }, (_, i) => i + 1);

  createEffect((prevId?: string) => {
    const id = props.tab.id;
    if (prevId === id) return id;
    const text = props.tab.content;
    const words = text.trim() ? text.trim().split(/\s+/).length : 0;
    setActiveLine(1);
    setState('cursorInfo', { line: 1, col: 1, words, chars: text.length });
    return id;
  });

  const syncCursor = (el: HTMLTextAreaElement) => {
    const text = el.value;
    const pos = el.selectionStart ?? 0;
    const before = text.slice(0, pos);
    const lines = before.split(/\r?\n/);
    const line = lines.length;
    const col = lines[lines.length - 1].length + 1;
    const words = text.trim() ? text.trim().split(/\s+/).length : 0;
    setActiveLine(line);
    setState('cursorInfo', { line, col, words, chars: text.length });
  };

  const syncScroll = () => {
    if (gutterRef && textareaRef) {
      gutterRef.scrollTop = textareaRef.scrollTop;
    }
  };

  return (
    <div style={{ flex: 1, display: 'flex', 'flex-direction': 'column', 'min-height': 0 }}>
      <div class="editor-breadcrumb">
        <span class="mono">{props.tab.path.split('/').join(' › ')}</span>
        <div class="row" style={{ gap: '8px' }}>
          <Show when={props.tab.dirty}>
            <span style={{ color: 'var(--amber)' }}>unsaved</span>
          </Show>
          <span>{lineCount()} lines</span>
        </div>
      </div>

      <div class="editor-surface">
        <div class="editor-gutter" ref={gutterRef}>
          <For each={lineNumbers()}>
            {(num) => (
              <div class={`gutter-line ${num === activeLine() ? 'active-line' : ''}`}>
                {num}
              </div>
            )}
          </For>
        </div>
        <textarea
          ref={textareaRef}
          class="code-textarea"
          spellcheck={false}
          value={props.tab.content}
          onScroll={syncScroll}
          onClick={(e) => syncCursor(e.currentTarget)}
          onKeyUp={(e) => syncCursor(e.currentTarget)}
          onInput={(e) => {
            const val = e.currentTarget.value;
            const id = props.tab.id;
            setState('tabs', (x) => x.id === id, (prev) =>
              prev.kind === 'file' ? { ...prev, content: val, dirty: val !== prev.savedContent } : prev,
            );
            syncCursor(e.currentTarget);
          }}
        />
      </div>
    </div>
  );
}

export function EditorPane() {
  const activeTab = () => state.tabs.find((t) => t.id === state.activeTabId);

  const newFilePrompt = async () => {
    const name = window.prompt('New file path (relative to workspace):', 'notes/untitled.md');
    if (!name?.trim()) return;
    await createWorkspaceFile(name.trim(), '');
  };

  return (
    <section class="editor-pane">
      <Show when={state.showFileSidebar}>
        <aside class="file-sidebar">
          <div class="drawer-header" style={{ height: '30px', padding: '0 8px' }}>
            <span class="drawer-title" style={{ 'font-size': '10.5px', 'letter-spacing': '0.04em', color: 'var(--text-secondary)' }}>
              PROJECT
            </span>
            <div class="row" style={{ gap: '2px' }}>
              <button class="icon-btn" style={{ width: '20px', height: '20px' }} onClick={newFilePrompt} title="New File">
                <FilePlus size={12} />
              </button>
              <Show when={state.appMode === 'creative'}>
                <button
                  class="icon-btn"
                  style={{ width: '20px', height: '20px' }}
                  onClick={() =>
                    launchSubagent({
                      title: 'Scratch Subagent',
                      task_prompt: 'Inspect workspace entities and draft notes.',
                      selected_text: '',
                      message_ids: [],
                    })
                  }
                  title="New isolated Subagent tab"
                >
                  <Sparkles size={12} style={{ color: 'var(--purple)' }} />
                </button>
              </Show>
            </div>
          </div>
          <HarnessPanel />
          <div class="file-tree">
            <For each={state.files}>{(entry) => <FileTreeNode entry={entry} depth={0} />}</For>
          </div>
        </aside>
      </Show>

      <div class="editor-main">
        <div class="tab-bar" style={{ height: '30px' }}>
          <button
            class="icon-btn"
            style={{ margin: '0 4px', 'flex-shrink': 0, width: '22px', height: '22px' }}
            onClick={toggleFileSidebar}
            title="Toggle project file tree"
          >
            <PanelLeft size={13} />
          </button>

          <For each={state.tabs}>
            {(tab) => (
              <div
                class={`editor-tab ${tab.id === state.activeTabId ? 'active' : ''} ${tab.kind === 'subagent' ? 'subagent' : ''}`}
                onClick={() => setState('activeTabId', tab.id)}
              >
                <Show when={tab.kind === 'subagent'}>
                  <Sparkles size={11} style={{ color: 'var(--purple)' }} />
                </Show>
                <Show when={tab.kind === 'file'}>{fileIcon(tab.title)}</Show>
                <span>{tab.title}</span>
                <Show when={tab.kind !== 'subagent' && tab.dirty}>
                  <span style={{ color: 'var(--amber)' }}>●</span>
                </Show>
                <button
                  class="icon-btn"
                  style={{ width: '16px', height: '16px' }}
                  onClick={(e) => {
                    e.stopPropagation();
                    closeTab(tab.id);
                  }}
                >
                  <X size={10} />
                </button>
              </div>
            )}
          </For>

          <div style={{ flex: 1 }} />
          <Show when={activeTab()?.kind === 'file'}>
            <button
              class="btn sm"
              style={{ 'margin-right': '6px', height: '21px' }}
              onClick={() => saveActiveTab()}
              title="Save file (Ctrl/Cmd+S)"
            >
              <Save size={11} /> Save
            </button>
          </Show>
        </div>

        <Show
          when={activeTab()}
          fallback={
            <div class="empty-state" style={{ background: 'var(--bg-editor)' }}>
              <Show
                when={state.appMode === 'editor'}
                fallback={
                  <>
                    <div style={{ 'font-weight': 600, color: 'var(--text-secondary)' }}>
                      Creative Workspace Editor &amp; Subagent Tabs
                    </div>
                    <div style={{ 'font-size': '12px', 'max-width': '380px' }}>
                      Open a file from the left tree, edit a Card’s free-form sections, or launch an isolated Subagent scratch tab.
                    </div>
                    <div class="row wrap" style={{ 'justify-content': 'center' }}>
                      <button class="btn sm" onClick={() => openWorkspaceFile('characters/mara-kestrel/card.json')}>
                        Open Mara Kestrel Card
                      </button>
                      <button class="btn sm" onClick={() => openWorkspaceFile('lorebooks/harbor-factions.json')}>
                        Open Lorebook
                      </button>
                      <button
                        class="btn sm"
                        onClick={() =>
                          launchSubagent({
                            title: 'Scratch Subagent',
                            task_prompt: 'Summarize the harbor mystery hooks.',
                            selected_text: '',
                            message_ids: [],
                          })
                        }
                      >
                        <Sparkles size={11} style={{ color: 'var(--purple)' }} /> New Subagent Tab
                      </button>
                    </div>
                  </>
                }
              >
                <div style={{ 'font-size': '13px', 'font-weight': 600, color: 'var(--text-secondary)' }}>
                  {state.activeWorkspace?.name ?? 'Workspace'}
                </div>
                <div style={{ 'font-size': '12px', color: 'var(--text-muted)', 'max-width': '340px' }}>
                  Open a file from the sidebar, create a new note or script, or ask the Agent to draft edits as reviewable diffs.
                </div>
                <div class="row wrap" style={{ 'justify-content': 'center', gap: '6px', 'margin-top': '4px' }}>
                  <button class="btn sm" onClick={newFilePrompt}>
                    <FilePlus size={12} /> New File
                  </button>
                  <button class="btn sm" onClick={() => setEditorAgentOpen(true)}>
                    <Bot size={12} style={{ color: 'var(--accent)' }} /> Open Agent
                  </button>
                  <button class="btn sm" onClick={() => setState('activeModal', 'palette')}>
                    ⌘K Command Palette
                  </button>
                </div>
              </Show>
            </div>
          }
        >
          {(tab) => (
            <>
              <Show when={tab().kind === 'file' ? (tab() as Extract<EditorTab, { kind: 'file' }>) : null} keyed>
                {(ft) => <EditorSurfaceWithGutter tab={ft} />}
              </Show>

              <Show when={tab().kind === 'card'}>
                {(() => {
                  const ct = () => tab() as Extract<EditorTab, { kind: 'card' }>;
                  return (
                    <CardEditor
                      card={ct().card}
                      source={ct().source}
                      dirty={ct().dirty}
                      onChange={(nextCard) => {
                        setState('tabs', (x) => x.id === ct().id, { card: nextCard, dirty: true });
                      }}
                      onSave={() => void saveActiveTab()}
                    />
                  );
                })()}
              </Show>

              <Show when={tab().kind === 'subagent'}>
                <SubagentTab subagentId={(tab() as Extract<EditorTab, { kind: 'subagent' }>).subagentId} />
              </Show>
            </>
          )}
        </Show>
      </div>
    </section>
  );
}
