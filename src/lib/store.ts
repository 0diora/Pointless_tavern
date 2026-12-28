import { createStore } from 'solid-js/store';
import type {
  AgentTraceStep,
  AppSettings,
  AssembledPrompt,
  CardManifest,
  CardSummary,
  ConsoleLogEntry,
  FileEntry,
  FilePermission,
  HarnessSettingsPatch,
  HarnessState,
  Lorebook,
  PromptPreset,
  SubagentSession,
  ToolProposal,
  TranscriptState,
  VaultSnapshot,
  WorkspaceConfig,
} from '../types/domain.ts';
import type { ButtonRunResult, EditorSkill, RoleplayEntry, ToolLibraryEntry, WorkflowButton } from '../types/domain.ts';
import { ipcInvoke, streamChatTurn } from './ipc.ts';
import { loadBoolPref, loadNumberPref, savePref } from './utils.ts';

export type EditorTab =
  | {
      id: string;
      kind: 'file';
      title: string;
      path: string;
      content: string;
      savedContent: string;
      dirty: boolean;
    }
  | {
      id: string;
      kind: 'card';
      title: string;
      source: 'library' | 'workspace';
      category: string;
      cardId: string;
      card: CardManifest;
      dirty: boolean;
    }
  | {
      id: string;
      kind: 'subagent';
      title: string;
      subagentId: string;
    };

export type ActiveModal = null | 'palette' | 'settings' | 'connections' | 'presets' | 'lorebooks';
/** Button editor: null = closed, 'new' = create, otherwise the button id being edited. */
export type ButtonEditorTarget = null | 'new' | string;
export type RightDrawer = null | 'cards' | 'inspector';
export type AppMode = 'editor' | 'creative';

export interface EditorAgentMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  proposalId?: string;
  fileRef?: string;
  ts: string;
}

export interface AppState {
  ready: boolean;
  error: string | null;
  appMode: AppMode;
  vaultPath: string;
  categories: string[];
  workspaces: WorkspaceConfig[];
  activeWorkspace: WorkspaceConfig | null;
  presets: PromptPreset[];
  globalVars: Record<string, string>;
  settings: AppSettings | null;
  files: FileEntry[];
  libraryCards: CardSummary[];
  workspaceCards: CardSummary[];
  lorebooks: Lorebook[];
  chats: string[];
  transcript: TranscriptState | null;
  assembledPrompt: AssembledPrompt | null;
  proposals: ToolProposal[];
  trace: AgentTraceStep[];
  subagents: SubagentSession[];
  logs: ConsoleLogEntry[];
  // UI layout
  toolbarPinned: boolean;
  toolbarHoverVisible: boolean;
  splitRatio: number; // 0..1 top pane height ratio (can be 0 or 1!) in Creative mode
  terminalOpen: boolean;
  terminalHeight: number;
  rightDrawer: RightDrawer; // Creative mode drawer ('cards' | 'inspector')
  lastCreativeDrawer: RightDrawer;
  editorAgentOpen: boolean; // Editor mode Zed-like right Assistant/Agent panel
  editorAgentMessages: EditorAgentMessage[];
  editorAgentBusy: boolean;
  cursorInfo: { line: number; col: number; words: number; chars: number };
  inspectorTab: 'prompt' | 'state' | 'trace' | 'diffs' | 'harness';
  harness: HarnessState | null;
  harnessBusy: boolean;
  buttons: WorkflowButton[];
  editorSkills: EditorSkill[];
  tools: ToolLibraryEntry[];
  roleplay: RoleplayEntry[];
  buttonEditor: ButtonEditorTarget;
  runningButtonId: string | null;
  contextWarning: string | null;
  activeModal: ActiveModal;
  showFileSidebar: boolean;
  // Editor tabs
  tabs: EditorTab[];
  activeTabId: string | null;
  // Interaction mode & streaming
  chatMode: 'rp' | 'agent';
  streaming: boolean;
  streamingText: string;
  selectedCardKey: string | null; // "source:category/id"
  toast: string | null;
}

function loadAppMode(): AppMode {
  try {
    return localStorage.getItem('pt_app_mode') === 'creative' ? 'creative' : 'editor';
  } catch {
    return 'editor';
  }
}

export const [state, setState] = createStore<AppState>({
  ready: false,
  error: null,
  appMode: loadAppMode(),
  vaultPath: 'user/data',
  categories: [],
  workspaces: [],
  activeWorkspace: null,
  presets: [],
  globalVars: {},
  settings: null,
  files: [],
  libraryCards: [],
  workspaceCards: [],
  lorebooks: [],
  chats: [],
  transcript: null,
  assembledPrompt: null,
  proposals: [],
  trace: [],
  subagents: [],
  logs: [],
  toolbarPinned: loadBoolPref('pt_toolbar_pinned', true),
  toolbarHoverVisible: false,
  splitRatio: loadNumberPref('pt_split_ratio', 0.44),
  terminalOpen: loadBoolPref('pt_terminal_open', false),
  terminalHeight: loadNumberPref('pt_terminal_height', 165),
  rightDrawer: 'cards',
  lastCreativeDrawer: 'cards',
  editorAgentOpen: loadBoolPref('pt_editor_agent_open', true),
  editorAgentMessages: [],
  editorAgentBusy: false,
  cursorInfo: { line: 1, col: 1, words: 0, chars: 0 },
  inspectorTab: 'prompt',
  harness: null,
  harnessBusy: false,
  buttons: [],
  editorSkills: [],
  tools: [],
  roleplay: [],
  buttonEditor: null,
  runningButtonId: null,
  contextWarning: null,
  activeModal: null,
  showFileSidebar: loadBoolPref('pt_show_files', true),
  tabs: [],
  activeTabId: null,
  chatMode: 'rp',
  streaming: false,
  streamingText: '',
  selectedCardKey: null,
  toast: null,
});

export function setAppMode(mode: AppMode): void {
  if (state.appMode === mode) return;
  if (mode === 'editor') {
    // Remember whichever Creative drawer was open so switching back feels instant
    setState('lastCreativeDrawer', state.rightDrawer);
    setState('appMode', 'editor');
  } else {
    setState('appMode', 'creative');
    setState('rightDrawer', state.lastCreativeDrawer ?? 'cards');
  }
  savePref('pt_app_mode', mode);
  notify(mode === 'editor' ? 'Switched to Editor mode (RP hidden)' : 'Switched to Creative / RP mode');
}

export function setEditorAgentOpen(open: boolean): void {
  setState('editorAgentOpen', open);
  savePref('pt_editor_agent_open', open);
}

let toastTimer: ReturnType<typeof setTimeout> | null = null;
export function notify(msg: string): void {
  setState('toast', msg);
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => setState('toast', null), 2800);
}

export function setToolbarPinned(pinned: boolean): void {
  setState('toolbarPinned', pinned);
  savePref('pt_toolbar_pinned', pinned);
}

export function setSplitRatio(ratio: number): void {
  const clamped = Math.max(0, Math.min(1, ratio));
  setState('splitRatio', clamped);
  savePref('pt_split_ratio', clamped);
}

export function setTerminalOpen(open: boolean): void {
  setState('terminalOpen', open);
  savePref('pt_terminal_open', open);
}

export function setTerminalHeight(h: number): void {
  const clamped = Math.max(88, Math.min(460, Math.round(h)));
  setState('terminalHeight', clamped);
  savePref('pt_terminal_height', clamped);
}

export function toggleFileSidebar(): void {
  const next = !state.showFileSidebar;
  setState('showFileSidebar', next);
  savePref('pt_show_files', next);
}

export function resetWorkspaceViewState(): void {
  setState({
    tabs: [],
    activeTabId: null,
    editorAgentMessages: [],
    cursorInfo: { line: 1, col: 1, words: 0, chars: 0 },
  });
}

export async function refreshAll(): Promise<void> {
  try {
    const snap = await ipcInvoke<VaultSnapshot>('get_snapshot');
    setState({
      vaultPath: snap.vault_path,
      categories: snap.categories,
      workspaces: snap.workspaces,
      activeWorkspace: snap.active_workspace,
      presets: snap.presets,
      globalVars: snap.global_vars,
      settings: snap.settings,
    });
    await Promise.all([
      refreshCards(),
      refreshWorkspaceData(),
      refreshRuntimeLists(),
    ]);
    // Open workspace scratchpad automatically on initial boot so the Zed editor feels alive immediately
    if (state.tabs.length === 0 && state.files.some((f) => f.name === 'notes' && f.children?.some((c) => c.path === 'notes/scratchpad.md'))) {
      await openWorkspaceFile('notes/scratchpad.md');
    }
    setState('ready', true);
    setState('error', null);
  } catch (err) {
    setState('error', err instanceof Error ? err.message : String(err));
  }
}

export async function refreshCards(): Promise<void> {
  const [cats, lib, ws] = await Promise.all([
    ipcInvoke<string[]>('list_categories'),
    ipcInvoke<CardSummary[]>('list_cards', { category: 'all', source: 'library' }),
    ipcInvoke<CardSummary[]>('list_cards', { category: 'all', source: 'workspace' }),
  ]);
  setState({ categories: cats, libraryCards: lib, workspaceCards: ws });
}

export async function refreshWorkspaceData(): Promise<void> {
  void refreshButtons();
  const [files, lorebooks, chats, transcript, harness] = await Promise.all([
    ipcInvoke<FileEntry[]>('list_workspace_files'),
    ipcInvoke<Lorebook[]>('list_lorebooks'),
    ipcInvoke<string[]>('list_chats'),
    ipcInvoke<TranscriptState>('get_transcript'),
    ipcInvoke<HarnessState>('get_harness'),
  ]);
  setState({ files, lorebooks, chats, transcript, harness });
  try {
    const prompt = await ipcInvoke<AssembledPrompt>('assemble_prompt', { input: '' });
    setState('assembledPrompt', prompt);
  } catch {
    // ignore if empty workspace has no presets yet
  }
}

export async function refreshRuntimeLists(): Promise<void> {
  const [proposals, trace, subagents, logs] = await Promise.all([
    ipcInvoke<ToolProposal[]>('list_proposals'),
    ipcInvoke<AgentTraceStep[]>('list_trace'),
    ipcInvoke<SubagentSession[]>('list_subagents'),
    ipcInvoke<ConsoleLogEntry[]>('get_logs'),
  ]);
  setState({ proposals, trace, subagents, logs });
}

export async function openWorkspaceFile(relPath: string): Promise<void> {
  // If path is a card.json inside a card directory, open the Universal Card Editor!
  const cardMatch = relPath.match(/^([^/]+)\/([^/]+)\/card\.json$/);
  if (cardMatch && !['lorebooks', 'chats', 'assets'].includes(cardMatch[1])) {
    await openCardEditorTab(cardMatch[1], cardMatch[2], 'workspace');
    return;
  }

  const existing = state.tabs.find((t) => t.kind === 'file' && t.path === relPath);
  if (existing) {
    setState('activeTabId', existing.id);
    if (state.splitRatio < 0.08) setSplitRatio(0.44);
    return;
  }
  try {
    const content = await ipcInvoke<string>('read_workspace_file', { path: relPath });
    const id = `file:${relPath}`;
    const title = relPath.split('/').pop() ?? relPath;
    setState('tabs', (prev) => [...prev, { id, kind: 'file', title, path: relPath, content, savedContent: content, dirty: false }]);
    setState('activeTabId', id);
    if (state.splitRatio < 0.08) setSplitRatio(0.44);
  } catch (err) {
    notify(`Could not open ${relPath}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export async function openCardEditorTab(category: string, cardId: string, source: 'library' | 'workspace'): Promise<void> {
  const id = `card:${source}:${category}/${cardId}`;
  const existing = state.tabs.find((t) => t.id === id);
  if (existing) {
    setState('activeTabId', id);
    if (state.splitRatio < 0.08) setSplitRatio(0.44);
    return;
  }
  const card = await ipcInvoke<CardManifest>('get_card', { category, id: cardId, source });
  setState('tabs', (prev) => [
    ...prev,
    {
      id,
      kind: 'card',
      title: `${card.name}${source === 'library' ? ' [lib]' : ''}`,
      source,
      category,
      cardId,
      card,
      dirty: false,
    },
  ]);
  setState('activeTabId', id);
  if (state.splitRatio < 0.08) setSplitRatio(0.44);
}

export function closeTab(tabId: string): void {
  const idx = state.tabs.findIndex((t) => t.id === tabId);
  if (idx === -1) return;
  const remaining = state.tabs.filter((t) => t.id !== tabId);
  setState('tabs', remaining);
  if (state.activeTabId === tabId) {
    setState('activeTabId', remaining[Math.max(0, idx - 1)]?.id ?? null);
  }
}

export async function saveActiveTab(): Promise<void> {
  const tab = state.tabs.find((t) => t.id === state.activeTabId);
  if (!tab || tab.kind === 'subagent') return;
  if (tab.kind === 'file') {
    await ipcInvoke('write_workspace_file', { path: tab.path, content: tab.content });
    setState('tabs', (t) => t.id === tab.id, { savedContent: tab.content, dirty: false });
    notify(`Saved ${tab.path}`);
  } else if (tab.kind === 'card') {
    const saved = await ipcInvoke<CardManifest>('save_card', { card: tab.card, source: tab.source });
    setState('tabs', (t) => t.id === tab.id, {
      card: saved,
      title: `${saved.name}${tab.source === 'library' ? ' [lib]' : ''}`,
      dirty: false,
    });
    await refreshCards();
    await refreshWorkspaceData();
    notify(`Saved card "${saved.name}" (${tab.source})`);
  }
  await refreshRuntimeLists();
}

export async function copyCardToWorkspace(category: string, cardId: string): Promise<void> {
  const res = await ipcInvoke<{ target_path: string; card: CardManifest }>('copy_card_to_workspace', {
    category,
    id: cardId,
    overwrite: true,
  });
  await refreshCards();
  await refreshWorkspaceData();
  await refreshRuntimeLists();
  notify(`Copied "${res.card.name}" → workspace/${res.target_path}`);
}

export async function sendChatMessage(content: string): Promise<void> {
  if (state.streaming) return;
  setState({ streaming: true, streamingText: '' });
  try {
    await streamChatTurn(content, state.chatMode, (event, data) => {
      if (event === 'token') {
        const chunk = (data as { text: string }).text ?? '';
        setState('streamingText', (prev) => prev + chunk);
      } else if (event === 'transcript') {
        setState('transcript', data as TranscriptState);
      } else if (event === 'prompt') {
        setState('assembledPrompt', data as AssembledPrompt);
      } else if (event === 'harness') {
        const h = data as HarnessState;
        setState('harness', h);
        if (h.stats.truncated) {
          setState('contextWarning', `Context overfilled: readable chat files were clipped to fit the ${h.stats.budget_tokens}-token budget.`);
        }
      } else if (event === 'proposal') {
        const prop = data as ToolProposal;
        setState('proposals', (prev) => [prop, ...prev]);
        setState({ rightDrawer: 'inspector', inspectorTab: 'diffs' });
        notify(`Agent proposed ${prop.tool_name} — review in Inspector`);
      } else if (event === 'error') {
        notify(`Model error: ${(data as { message: string }).message}`);
      }
    });
  } catch (err) {
    notify(`Error: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    setState({ streaming: false, streamingText: '' });
    await refreshRuntimeLists();
    await refreshWorkspaceData();
  }
}

export async function launchSubagent(params: {
  title: string;
  task_prompt: string;
  selected_text: string;
  message_ids: string[];
}): Promise<void> {
  const session = await ipcInvoke<SubagentSession>('create_subagent', {
    title: params.title,
    task_prompt: params.task_prompt,
    selected_text: params.selected_text,
    message_ids: params.message_ids,
    entity_refs: state.workspaceCards.map((c) => c.path),
  });
  setState('subagents', (prev) => [...prev, session]);
  const tabId = `sub:${session.id}`;
  setState('tabs', (prev) => [...prev, { id: tabId, kind: 'subagent', title: session.title, subagentId: session.id }]);
  setState('activeTabId', tabId);
  if (state.splitRatio < 0.28) setSplitRatio(0.46);
  await refreshRuntimeLists();
  notify(`Opened isolated subagent tab "${session.title}"`);
}

export async function runConsoleCommand(line: string): Promise<void> {
  const res = await ipcInvoke<{ logs: ConsoleLogEntry[]; output: string }>('run_command', { line });
  setState('logs', res.logs);
  if (line.startsWith('/copy') || line.startsWith('/branch') || line.startsWith('/setvar')) {
    await refreshAll();
  } else if (line.startsWith('/prompt')) {
    const prompt = await ipcInvoke<AssembledPrompt>('assemble_prompt', { input: '' });
    setState('assembledPrompt', prompt);
  }
}

export async function createWorkspaceFile(relPath: string, initialContent = ''): Promise<void> {
  try {
    await ipcInvoke('write_workspace_file', { path: relPath, content: initialContent });
    await refreshWorkspaceData();
    await openWorkspaceFile(relPath);
    notify(`Created ${relPath}`);
  } catch (err) {
    notify(`Create failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export async function deleteWorkspaceFile(relPath: string): Promise<void> {
  try {
    await ipcInvoke('delete_workspace_file', { path: relPath });
    const tab = state.tabs.find((t) => t.kind === 'file' && t.path === relPath);
    if (tab) closeTab(tab.id);
    await refreshWorkspaceData();
    await refreshCards();
    notify(`Deleted ${relPath}`);
  } catch (err) {
    notify(`Delete failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export async function sendEditorAgentMessage(instruction: string): Promise<void> {
  const trimmed = instruction.trim();
  if (!trimmed || state.editorAgentBusy) return;
  const activeTab = state.tabs.find((t) => t.id === state.activeTabId);
  const activeFile =
    activeTab && activeTab.kind === 'file'
      ? { path: activeTab.path, content: activeTab.content }
      : null;

  const userMsg: EditorAgentMessage = {
    id: `em_${Date.now().toString(36)}_u`,
    role: 'user',
    content: trimmed,
    fileRef: activeFile?.path,
    ts: new Date().toISOString(),
  };
  setState('editorAgentMessages', (prev) => [...prev, userMsg]);
  setState('editorAgentBusy', true);
  try {
    const res = await ipcInvoke<{ reply: string; proposal: ToolProposal | null }>('run_editor_agent', {
      instruction: trimmed,
      active_file: activeFile,
    });
    const assistantMsg: EditorAgentMessage = {
      id: `em_${Date.now().toString(36)}_a`,
      role: 'assistant',
      content: res.reply,
      proposalId: res.proposal?.id,
      ts: new Date().toISOString(),
    };
    setState('editorAgentMessages', (prev) => [...prev, assistantMsg]);
    await refreshRuntimeLists();
  } catch (err) {
    setState('editorAgentMessages', (prev) => [
      ...prev,
      {
        id: `em_${Date.now().toString(36)}_e`,
        role: 'assistant',
        content: `Error: ${err instanceof Error ? err.message : String(err)}`,
        ts: new Date().toISOString(),
      },
    ]);
  } finally {
    setState('editorAgentBusy', false);
  }
}

export async function refreshOpenFileTab(relPath: string): Promise<void> {
  const tab = state.tabs.find((t) => t.kind === 'file' && t.path === relPath);
  if (!tab) return;
  try {
    const content = await ipcInvoke<string>('read_workspace_file', { path: relPath });
    setState('tabs', (t) => t.id === tab.id, { content, savedContent: content, dirty: false });
  } catch {
    // ignore if deleted
  }
}

// --- Harness actions (per-chat chat_history.json + per-file r/w grants) ---

export function harnessPermission(relPath: string): FilePermission {
  return state.harness?.files.find((f) => f.path === relPath)?.permission ?? 'rw';
}

export function harnessEntry(relPath: string) {
  return state.harness?.files.find((f) => f.path === relPath) ?? null;
}

export async function cycleFilePermission(relPath: string, axis: 'r' | 'w'): Promise<void> {
  try {
    const harness = await ipcInvoke<HarnessState>('cycle_file_permission', { path: relPath, axis });
    setState('harness', harness);
    const entry = harness.files.find((f) => f.path === relPath);
    notify(`${relPath} → ${entry?.permission ?? 'rw'} (${axis === 'r' ? 'context' : 'model edits'} ${entry?.permission.includes(axis) ? 'on' : 'off'})`);
  } catch (err) {
    notify(`Grant failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export async function setFilePermission(relPath: string, permission: FilePermission): Promise<void> {
  try {
    const harness = await ipcInvoke<HarnessState>('set_file_permission', { path: relPath, permission });
    setState('harness', harness);
  } catch (err) {
    notify(`Grant failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/** Shared permission of a folder's files, or 'mixed' when they disagree. */
export function folderPermission(folderPath: string): FilePermission | 'mixed' | 'none' {
  const prefix = `${folderPath}/`;
  const perms = new Set(
    (state.harness?.files ?? []).filter((f) => f.path.startsWith(prefix)).map((f) => f.permission),
  );
  if (perms.size === 0) return 'none';
  if (perms.size === 1) return [...perms][0];
  return 'mixed';
}

/** Folder pill click: flip one axis and overwrite every file under the folder. */
export async function cycleFolderPermission(folderPath: string, axis: 'r' | 'w'): Promise<void> {
  const current = folderPermission(folderPath);
  const base: FilePermission = current === 'mixed' || current === 'none' ? 'rw' : current;
  const next = base.split('');
  const idx = axis === 'r' ? 0 : 1;
  next[idx] = next[idx] === '-' ? (axis === 'r' ? 'r' : 'w') : '-';
  try {
    const harness = await ipcInvoke<HarnessState>('set_folder_permission', {
      folder: folderPath,
      permission: next.join(''),
    });
    setState('harness', harness);
    notify(`${folderPath}/ → ${next.join('')} on all files`);
  } catch (err) {
    notify(`Folder grant failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export async function pinHarnessFile(relPath: string, pinned: boolean): Promise<void> {
  try {
    const harness = await ipcInvoke<HarnessState>('pin_harness_file', { path: relPath, pinned });
    setState('harness', harness);
    notify(pinned ? `Pinned ${relPath} into context` : `Unpinned ${relPath}`);
  } catch (err) {
    notify(`Pin failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export async function saveHarnessSettings(patch: HarnessSettingsPatch): Promise<void> {
  try {
    const harness = await ipcInvoke<HarnessState>('save_harness_settings', { patch });
    setState('harness', harness);
  } catch (err) {
    notify(`Harness settings failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export async function compactHarness(): Promise<void> {
  try {
    const harness = await ipcInvoke<HarnessState>('compact_harness');
    setState('harness', harness);
    notify('Compacted harness (dropped unpinned auto-selected grants)');
  } catch (err) {
    notify(`Compaction blocked: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/** Ask the harness skill to attach the files this task actually needs. */
export async function autoSelectHarness(instruction?: string): Promise<void> {
  const task = instruction?.trim() || 'Summarize the most relevant workspace context for the current chat.';
  setState('harnessBusy', true);
  try {
    const res = await ipcInvoke<{ harness: HarnessState; picked: { path: string; score: number; rationale: string }[] }>(
      'auto_select_harness',
      { instruction: task },
    );
    setState('harness', res.harness);
    if (res.picked.length) {
      notify(`Harness picked ${res.picked.length} file(s): ${res.picked.map((p) => p.path).join(', ')}`);
      await refreshWorkspaceData();
    } else {
      notify('No new files matched this task.');
    }
  } catch (err) {
    notify(`Auto-select failed: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    setState('harnessBusy', false);
  }
}

/** Fan these grants out to every other chat in the workspace. */
export async function propagateHarnessGrants(): Promise<void> {
  try {
    const res = await ipcInvoke<{ source: string; applied_to: string[] }>('propagate_harness_grants');
    notify(`Applied grants from ${res.source} to ${res.applied_to.length} other chat(s)`);
    await refreshWorkspaceData();
  } catch (err) {
    notify(`Grant propagation failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export async function createChatSession(name?: string): Promise<void> {
  try {
    const res = await ipcInvoke<{ chat_id: string; harness: HarnessState }>('create_chat', { name });
    setState('harness', res.harness);
    notify(`New chat ${res.chat_id} — ${res.harness.file_path} created`);
    await refreshWorkspaceData();
  } catch (err) {
    notify(`New chat failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export async function selectChatSession(chatId: string): Promise<void> {
  try {
    const res = await ipcInvoke<{ chat_id: string; harness: HarnessState }>('select_chat', { chat_id: chatId });
    setState('harness', res.harness);
    await refreshAll();
    notify(`Switched to chat ${res.chat_id}`);
  } catch (err) {
    notify(`Chat switch failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export function openHarnessFile(): void {
  const rel = state.harness?.file_path;
  if (rel) void openWorkspaceFile(rel);
}

// --- Workflow buttons ---

export async function refreshButtons(): Promise<void> {
  try {
    const [buttons, roleplay, editorSkills, tools] = await Promise.all([
      ipcInvoke<WorkflowButton[]>('list_buttons'),
      ipcInvoke<RoleplayEntry[]>('list_roleplay'),
      ipcInvoke<EditorSkill[]>('list_editor_skills'),
      ipcInvoke<ToolLibraryEntry[]>('list_tools'),
    ]);
    setState({ buttons, roleplay, editorSkills, tools });
  } catch (err) {
    notify(`Buttons failed to load: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export async function saveButtonDef(button: Partial<WorkflowButton>): Promise<boolean> {
  try {
    const buttons = await ipcInvoke<WorkflowButton[]>('save_button', { button });
    setState('buttons', buttons);
    notify(`Saved button "${button.label ?? ''}"`);
    return true;
  } catch (err) {
    notify(`Save failed: ${err instanceof Error ? err.message : String(err)}`);
    return false;
  }
}

export async function deleteButtonDef(buttonId: string): Promise<void> {
  try {
    const buttons = await ipcInvoke<WorkflowButton[]>('delete_button', { button_id: buttonId });
    setState('buttons', buttons);
    notify('Button deleted');
  } catch (err) {
    notify(`Delete failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/** Run a button with the given input. Roleplay output is appended to the roleplay field. */
export async function runWorkflowButton(buttonId: string, instruction: string): Promise<void> {
  if (state.runningButtonId) return;
  const label = state.buttons.find((b) => b.id === buttonId)?.label ?? buttonId;
  setState('runningButtonId', buttonId);
  try {
    const res = await ipcInvoke<ButtonRunResult>('run_button', { button_id: buttonId, instruction });
    if (res.roleplay_entry) {
      const entry = res.roleplay_entry;
      setState('roleplay', (prev) => [...prev, entry]);
    }
    const notes: string[] = [];
    if (res.writes_applied.length) notes.push(`wrote ${res.writes_applied.join(', ')}`);
    if (res.writes_denied.length) notes.push(`${res.writes_denied.length} write(s) refused`);
    if (res.dropped.length) notes.push(`${res.dropped.length} soft file(s) did not fit`);
    notify(`${label} done${notes.length ? ` — ${notes.join('; ')}` : ''}`);
    await refreshWorkspaceData();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.startsWith('Context overfilled')) setState('contextWarning', msg);
    else notify(`${label} failed: ${msg}`);
  } finally {
    setState('runningButtonId', null);
  }
}

export function dismissContextWarning(): void {
  setState('contextWarning', null);
}

// --- Editor skills (bottom-bar dock) ---

export async function setEditorSkillActive(name: string, active: boolean): Promise<void> {
  try {
    const editorSkills = await ipcInvoke<EditorSkill[]>('set_editor_skill_active', { name, active });
    setState('editorSkills', editorSkills);
  } catch (err) {
    notify(`Skill change failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/** Returns null on success, or the error message to show in the tool window. */
export async function saveToolText(text: string): Promise<string | null> {
  try {
    const tools = await ipcInvoke<ToolLibraryEntry[]>('save_tool', { text });
    setState('tools', tools);
    void refreshButtons();
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

export async function deleteTool(name: string): Promise<void> {
  try {
    const tools = await ipcInvoke<ToolLibraryEntry[]>('delete_tool', { name });
    setState('tools', tools);
    void refreshButtons();
  } catch (err) {
    notify(`Tool delete failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export async function setEditorToolActive(name: string, active: boolean): Promise<void> {
  try {
    const tools = await ipcInvoke<ToolLibraryEntry[]>('set_editor_tool_active', { name, active });
    setState('tools', tools);
  } catch (err) {
    notify(`Tool change failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}
