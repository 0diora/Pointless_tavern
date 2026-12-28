export type SectionType =
  | 'markdown'
  | 'tags'
  | 'image'
  | 'chat_examples'
  | 'json'
  | 'yaml'
  | 'file'
  | 'html';

export type PromptRole =
  | 'description'
  | 'personality'
  | 'style'
  | 'greeting'
  | 'scenario'
  | 'system_override'
  | 'post_history'
  | 'depth_note'
  | 'examples'
  | 'notes'
  | 'lore'
  | 'custom';

export interface SectionPromptMeta {
  include_in_prompt: boolean;
  priority: number;
  role?: PromptRole;
  depth?: number;
  activation?: {
    always?: boolean;
    keywords?: string[];
  };
}

export interface CardSection {
  id: string;
  title: string;
  type: SectionType;
  /** Optional relative file path inside the card folder (e.g. "sections/description.md"). */
  file?: string;
  /** Inline content (loaded/synced from `file` when `file` is set). */
  content: string;
  /** Optional prompt semantics — layout stays free. */
  prompt?: SectionPromptMeta;
}

export interface CardManifest {
  id: string;
  name: string;
  category: string;
  tags: string[];
  avatar?: string;
  version?: string;
  creator?: string;
  sections: CardSection[];
  extensions?: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface CardSummary {
  id: string;
  name: string;
  category: string;
  tags: string[];
  avatar?: string;
  summary: string;
  section_count: number;
  path: string;
  source: 'library' | 'workspace';
  in_workspace: boolean;
  updated_at: string;
}

export interface WorkspaceConfig {
  id: string;
  name: string;
  description?: string;
  active_chat: string;
  active_preset: string;
  user_name: string;
  persona: string;
  active_char_card?: string;
  variables: Record<string, string>;
  rolling_summary: string;
  created_at: string;
  updated_at: string;
}

export interface FileEntry {
  path: string;
  name: string;
  kind: 'file' | 'dir';
  size?: number;
  extension?: string;
  children?: FileEntry[];
}

export type MessageRole = 'system' | 'user' | 'assistant' | 'tool';

export interface MessageRevision {
  rev_id: string;
  content: string;
  speaker?: string;
  edited_at: string;
  reason?: string;
}

export interface TranscriptMessage {
  id: string;
  branch_id: string;
  parent_id: string | null;
  role: MessageRole;
  speaker: string;
  content: string;
  revisions: MessageRevision[];
  active_rev_index: number;
  swipes: string[];
  active_swipe_index: number;
  deleted: boolean;
  created_at: string;
  untrusted: boolean;
}

export type TranscriptEvent =
  | {
      event_id: string;
      seq: number;
      ts: string;
      type: 'message_added';
      branch_id: string;
      message_id: string;
      parent_id: string | null;
      role: MessageRole;
      speaker: string;
      content: string;
      untrusted?: boolean;
    }
  | {
      event_id: string;
      seq: number;
      ts: string;
      type: 'message_revised';
      branch_id: string;
      message_id: string;
      rev_id: string;
      content: string;
      speaker?: string;
      reason?: string;
    }
  | {
      event_id: string;
      seq: number;
      ts: string;
      type: 'revision_selected';
      branch_id: string;
      message_id: string;
      rev_index: number;
    }
  | {
      event_id: string;
      seq: number;
      ts: string;
      type: 'swipe_added';
      branch_id: string;
      message_id: string;
      content: string;
    }
  | {
      event_id: string;
      seq: number;
      ts: string;
      type: 'message_deleted';
      branch_id: string;
      message_id: string;
      deleted: boolean;
    }
  | {
      event_id: string;
      seq: number;
      ts: string;
      type: 'branch_created';
      branch_id: string;
      name: string;
      from_branch_id: string;
      fork_message_id: string | null;
    }
  | {
      event_id: string;
      seq: number;
      ts: string;
      type: 'summary_updated';
      branch_id: string;
      summary: string;
    }
  | {
      event_id: string;
      seq: number;
      ts: string;
      type: 'var_updated';
      branch_id: string;
      scope: 'local' | 'global';
      key: string;
      value: string | null;
    };

export interface TranscriptBranch {
  id: string;
  name: string;
  from_branch_id: string | null;
  fork_message_id: string | null;
  created_at: string;
}

export interface TranscriptState {
  chat_id: string;
  active_branch_id: string;
  branches: TranscriptBranch[];
  messages: TranscriptMessage[];
  all_events_count: number;
  rolling_summary: string;
  local_vars: Record<string, string>;
}

export interface LoreEntry {
  id: string;
  keys: string[];
  secondary_keys?: string[];
  comment: string;
  content: string;
  enabled: boolean;
  constant?: boolean;
  insertion_order: number;
  selective?: boolean;
  case_sensitive?: boolean;
  position?: 'before_char' | 'after_char' | 'depth';
  depth?: number;
}

export interface Lorebook {
  id: string;
  name: string;
  description?: string;
  entries: LoreEntry[];
  updated_at: string;
}

export type PromptBlockKind =
  | 'system_prompt'
  | 'card_section'
  | 'persona'
  | 'lore_before'
  | 'lore_after'
  | 'rolling_summary'
  | 'examples'
  | 'variables'
  | 'chat_history'
  | 'post_history'
  | 'custom';

export interface PresetBlock {
  id: string;
  label: string;
  kind: PromptBlockKind;
  role: 'system' | 'user' | 'assistant';
  enabled: boolean;
  order: number;
  content?: string;
  filter_roles?: PromptRole[];
}

export interface PromptPreset {
  id: string;
  name: string;
  description?: string;
  temperature: number;
  top_p: number;
  max_context_tokens: number;
  max_response_tokens: number;
  stop_sequences: string[];
  blocks: PresetBlock[];
}

export interface MacroTraceEntry {
  step: number;
  raw: string;
  name: string;
  resolved: string;
  depth: number;
  flags: string[];
  warning?: string;
}

export interface MacroResult {
  output: string;
  trace: MacroTraceEntry[];
  warnings: string[];
  local_vars: Record<string, string>;
  global_vars: Record<string, string>;
  seed: number;
}

export interface AssembledMessage {
  id: string;
  label: string;
  role: 'system' | 'user' | 'assistant';
  content: string;
  raw_content: string;
  tokens: number;
  truncated?: boolean;
  untrusted?: boolean;
}

export interface AssembledPrompt {
  preset_id: string;
  messages: AssembledMessage[];
  total_tokens: number;
  max_prompt_tokens: number;
  max_context_tokens: number;
  max_response_tokens: number;
  activated_lore: string[];
  included_cards: string[];
  macro_trace: MacroTraceEntry[];
  macro_warnings: string[];
  seed: number;
  built_at: string;
  /** Workspace files whose contents were pulled into this prompt by the harness. */
  harness_files?: string[];
  harness_tokens?: number;
  /** True when the harness budget clipped one or more readable files. */
  harness_truncated?: boolean;
}

export type ModelProviderMode = 'mock' | 'openai_compatible';

export type ApiType =
  | 'mock'
  | 'chat_completion'
  | 'text_completion'
  | 'kobold_classic'
  | 'novelai'
  | 'horde';

export type ChatCompletionSource =
  | 'openai'
  | 'claude'
  | 'openrouter'
  | 'ai21'
  | 'makersuite'
  | 'vertexai'
  | 'mistralai'
  | 'custom'
  | 'cohere'
  | 'perplexity'
  | 'groq'
  | 'chutes'
  | 'electronhub'
  | 'nanogpt'
  | 'deepseek'
  | 'aimlapi'
  | 'xai'
  | 'pollinations'
  | 'moonshot'
  | 'fireworks'
  | 'cometapi'
  | 'azure_openai'
  | 'zai'
  | 'siliconflow'
  | 'minimax'
  | 'workers_ai';

export type TextCompletionSource =
  | 'ooba'
  | 'mancer'
  | 'vllm'
  | 'aphrodite'
  | 'tabby'
  | 'koboldcpp'
  | 'togetherai'
  | 'llamacpp'
  | 'ollama'
  | 'infermaticai'
  | 'dreamgen'
  | 'openrouter'
  | 'featherless'
  | 'huggingface'
  | 'generic';

export type ProviderProtocol =
  | 'mock'
  | 'openai_chat'
  | 'anthropic'
  | 'google_gemini'
  | 'cohere_v2'
  | 'openai_text'
  | 'ollama_native'
  | 'huggingface_tgi'
  | 'kobold_classic'
  | 'novelai'
  | 'horde';

export interface ProviderExtraField {
  key:
    | 'reverse_proxy'
    | 'proxy_password'
    | 'region_variant'
    | 'azure_base_url'
    | 'azure_deployment_name'
    | 'azure_api_version'
    | 'workers_ai_account_id'
    | 'vertexai_project_id'
    | 'vertexai_region'
    | 'minimax_group_id'
    | 'custom_headers_json'
    | 'custom_body_json';
  label: string;
  placeholder?: string;
  type?: 'text' | 'password' | 'select' | 'json';
  options?: Array<{ value: string; label: string }>;
  hint?: string;
}

export interface ProviderSpec {
  id: string;
  name: string;
  api_type: ApiType;
  source: string;
  protocol: ProviderProtocol;
  default_base_url: string;
  models_path?: string;
  secret_key?: string;
  supports_reverse_proxy?: boolean;
  supports_streaming: boolean;
  requires_api_key?: boolean;
  local?: boolean;
  auth_header?: 'bearer' | 'x-api-key' | 'x-goog-api-key' | 'api-key' | 'none';
  default_model?: string;
  extra_fields?: ProviderExtraField[];
  notes?: string;
}

export interface ConnectionExtras {
  reverse_proxy?: string;
  proxy_password?: string;
  region_variant?: string;
  azure_base_url?: string;
  azure_deployment_name?: string;
  azure_api_version?: string;
  workers_ai_account_id?: string;
  vertexai_project_id?: string;
  vertexai_region?: string;
  minimax_group_id?: string;
  custom_headers_json?: string;
  custom_body_json?: string;
}

export interface ModelConfig {
  mode: ModelProviderMode;
  /** SillyTavern 1.20.1 top-level API family */
  api_type?: ApiType;
  /** Specific ST source (e.g. 'openrouter', 'claude', 'llamacpp', 'ollama', 'novelai', 'horde') */
  source?: string;
  base_url: string;
  api_key: string;
  model: string;
  stream: boolean;
  seed: number;
  timeout_ms?: number;
  active_profile_id?: string;
  extras?: ConnectionExtras;
}

export interface ConnectionProfile {
  id: string;
  name: string;
  api_type: ApiType;
  source: string;
  base_url: string;
  model: string;
  stream: boolean;
  seed: number;
  timeout_ms: number;
  secret_key?: string;
  extras?: ConnectionExtras;
  preset_id?: string;
  updated_at: string;
}

export interface SecretSummary {
  key: string;
  label: string;
  configured: boolean;
  preview: string;
}

export interface ConnectionTestResult {
  ok: boolean;
  status?: number;
  latency_ms: number;
  resolved_url: string;
  models: string[];
  message: string;
}

export interface AppSettings {
  vault_path: string;
  model: ModelConfig;
  allow_shell_tool: boolean;
  allow_web_fetch: boolean;
  auto_approve_safe_reads: boolean;
  default_user_name: string;
  default_persona: string;
}

export type ToolProposalStatus = 'pending' | 'approved' | 'rejected' | 'undone';

export interface ToolProposal {
  id: string;
  tool_name: string;
  summary: string;
  target_path?: string;
  args: Record<string, unknown>;
  before_content: string | null;
  after_content: string | null;
  diff: string;
  status: ToolProposalStatus;
  requires_shell_opt_in?: boolean;
  source_agent: 'main_agent' | 'subagent';
  subagent_id?: string;
  created_at: string;
  resolved_at?: string;
}

export interface AgentTraceStep {
  id: string;
  ts: string;
  actor: 'main_agent' | 'subagent' | 'system';
  subagent_id?: string;
  kind: 'thought' | 'tool_call' | 'tool_result' | 'proposal' | 'error' | 'warning';
  title: string;
  detail: string;
}

export interface SubagentArtifact {
  id: string;
  kind: 'text_patch' | 'new_card' | 'lore_entry' | 'branch_draft' | 'note';
  title: string;
  content: string;
  target_message_id?: string;
  card_category?: string;
  card_name?: string;
  applied?: boolean;
  discarded?: boolean;
}

export interface SubagentSession {
  id: string;
  title: string;
  task_prompt: string;
  input_packet: {
    selected_text: string;
    message_ids: string[];
    entity_refs: string[];
  };
  permissions: {
    read_workspace: boolean;
    propose_edits: boolean;
    allow_web_fetch: boolean;
    allow_shell: false;
  };
  steps: AgentTraceStep[];
  artifacts: SubagentArtifact[];
  status: 'idle' | 'running' | 'done' | 'error';
  created_at: string;
}

export type ConsoleLogLevel = 'info' | 'warn' | 'error' | 'tool' | 'shell' | 'prompt' | 'cmd';

export interface ConsoleLogEntry {
  id: string;
  ts: string;
  level: ConsoleLogLevel;
  source: string;
  message: string;
  detail?: string;
}

export interface VaultSnapshot {
  vault_path: string;
  categories: string[];
  workspaces: WorkspaceConfig[];
  active_workspace: WorkspaceConfig | null;
  presets: PromptPreset[];
  global_vars: Record<string, string>;
  settings: AppSettings;
}

export interface ImportReport<T> {
  item: T;
  warnings: string[];
  format: string;
}

// --- Harness: per-chat context file with per-file r/w grants ---
//
// Every chat owns a real `chats/<chat-id>/chat_history.json` file ("the harness").
// Each workspace file carries an independent two-axis grant:
//   r  -> the file's contents may be pulled into the AI's chat history/context
//   w  -> the AI may create / edit / delete that file
//   rw -> default for every file
// The harness file grants itself r/w the same way, so the agent can be allowed to
// compact its own history but never grant itself more than the user gave it.
export type FilePermission = 'rw' | 'r-' | '-w' | '--';
export type PermissionAxis = 'r' | 'w';
export type HarnessActor = 'user' | 'agent';

export interface HarnessFileEntry {
  path: string;
  permission: FilePermission;
  pinned: boolean;
  added_by: 'default' | 'user' | 'agent';
  auto_selected: boolean;
  rationale?: string;
  tokens: number;
  size: number;
  updated_at: string;
}

export interface HarnessStats {
  files_total: number;
  files_readable: number;
  files_writable: number;
  files_hidden: number;
  included: number;
  tokens: number;
  budget_tokens: number;
  truncated: boolean;
}

export interface HarnessState {
  schema: string;
  chat_id: string;
  branch_id: string;
  /** Workspace-relative path of the auto-created chat_history.json. */
  file_path: string;
  created_at: string;
  updated_at: string;
  default_permission: FilePermission;
  budget_tokens: number;
  auto_select: boolean;
  files: HarnessFileEntry[];
  stats: HarnessStats;
  transcript_messages: number;
}

export interface HarnessSettingsPatch {
  budget_tokens?: number;
  auto_select?: boolean;
  default_permission?: FilePermission;
}

// --- Workflow buttons (per-button pipeline) ---

/** r switch: off → soft (green, available) → hard (red, must be in context). */
export type ReadGrant = 'off' | 'soft' | 'hard';

export interface ButtonFileGrant {
  r: ReadGrant;
  w: boolean;
}

export type ButtonRole = 'user' | 'system' | 'assistant';

export interface ButtonSkill {
  id: string;
  name: string;
  description: string;
}

export interface WorkflowButton {
  id: string;
  label: string;
  system_prompt: string;
  /** Role the button's prompt message is sent with. Default: user. */
  role: ButtonRole;
  /** Workspace-relative paths this button's tree contains, with its own grants. */
  files: Record<string, ButtonFileGrant>;
  skills: string[];
  allow_outside: boolean;
  outside_paths: string[];
  allow_internet: boolean;
  roleplay_output: boolean;
  /** Names of library tools this button may offer to the model. */
  tools: string[];
  /** Context budget for this button's runs, in estimated tokens. */
  budget_tokens: number;
  updated_at: string;
}

export interface ButtonHistoryEntry {
  ts: string;
  input: string;
  output: string;
  writes_applied: string[];
  writes_denied: { path: string; reason: string }[];
  dropped: string[];
  tool_calls?: ToolCallRecord[];
}

export interface RoleplayEntry {
  id: string;
  button_id: string;
  label: string;
  text: string;
  ts: string;
}

export interface ButtonRunResult {
  button_id: string;
  output: string;
  roleplay_entry: RoleplayEntry | null;
  writes_applied: string[];
  writes_denied: { path: string; reason: string }[];
  dropped: string[];
  tool_calls: ToolCallRecord[];
  tokens: number;
  budget: number;
}

/** Editor skill (SKILL.md folder). Only the bottom-bar Skills dock uses these. */
export interface EditorSkill {
  name: string;
  description: string;
  active: boolean;
}

// --- Tools (OpenAI-style function definitions) ---

export interface ToolCallRecord {
  name: string;
  arguments: string;
}

export interface ToolLibraryEntry {
  name: string;
  description: string;
  /** Active for the editor agent (bottom-bar Tools dock). */
  editor_active: boolean;
  definition: Record<string, unknown>;
}
