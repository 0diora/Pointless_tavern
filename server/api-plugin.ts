import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
import { TavernBackend } from './backend.ts';
import type {
  AppSettings,
  CardManifest,
  ConnectionProfile,
  HarnessSettingsPatch,
  WorkflowButton,
  Lorebook,
  ModelConfig,
  PromptPreset,
  WorkspaceConfig,
} from '../src/types/domain.ts';

const MAX_BODY_BYTES = 25 * 1024 * 1024; // 25 MB cap (fits base64 PNG character cards)

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (c: Buffer) => {
      total += c.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error('Request body exceeds 25 MB limit'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function sendJson(res: ServerResponse, status: number, data: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(data));
}

function mimeFromExt(filePath: string): string {
  switch (path.extname(filePath).toLowerCase()) {
    case '.svg':
      return 'image/svg+xml';
    case '.png':
      return 'image/png';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.webp':
      return 'image/webp';
    case '.gif':
      return 'image/gif';
    default:
      return 'application/octet-stream';
  }
}

export function pointlessTavernApiPlugin(): Plugin {
  const backend = new TavernBackend(path.resolve(process.cwd(), 'user/data'));

  return {
    name: 'pointless-tavern-api',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const rawUrl = req.url ?? '';
        if (!rawUrl.startsWith('/api/')) return next();

        const url = new URL(rawUrl, 'http://local.internal');
        const pathname = url.pathname;
        const method = req.method ?? 'GET';

        try {
          // Asset streaming for card avatars/images
          if ((method === 'GET' || method === 'HEAD') && pathname === '/api/card-asset') {
            const source = (url.searchParams.get('source') === 'workspace' ? 'workspace' : 'library') as 'library' | 'workspace';
            const category = url.searchParams.get('category') ?? '';
            const id = url.searchParams.get('id') ?? '';
            const file = url.searchParams.get('file') ?? '';
            const full = backend.getCardAssetPath(source, category, id, file);
            if (!fs.existsSync(full)) return sendJson(res, 404, { error: 'Asset not found' });
            res.statusCode = 200;
            res.setHeader('Content-Type', mimeFromExt(full));
            if (method === 'HEAD') {
              res.end();
              return;
            }
            res.end(fs.readFileSync(full));
            return;
          }

          // Streaming RP / Agent generation over SSE
          if (method === 'POST' && pathname === '/api/chat/stream') {
            const body = JSON.parse(await readBody(req)) as { content?: string; mode?: 'rp' | 'agent' };
            res.statusCode = 200;
            res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
            res.setHeader('Cache-Control', 'no-cache');
            res.setHeader('Connection', 'keep-alive');
            res.flushHeaders?.();
            const sendEvent = (event: string, data: unknown) => {
              res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
            };
            try {
              await backend.streamChatTurn(body.content ?? '', sendEvent, body.mode ?? 'rp');
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              backend.log('error', 'model', msg);
              sendEvent('error', { message: msg });
            } finally {
              res.end();
            }
            return;
          }

          // Unified RPC endpoint mirroring Tauri invoke(cmd, args)
          if (method === 'POST' && pathname === '/api/invoke') {
            const { cmd, args = {} } = JSON.parse(await readBody(req)) as { cmd: string; args?: Record<string, unknown> };
            const out = await dispatch(backend, cmd, args);
            return sendJson(res, 200, { ok: true, data: out });
          }

          if (method === 'GET' && pathname === '/api/health') {
            return sendJson(res, 200, { ok: true, vault: backend.vaultRoot });
          }

          return sendJson(res, 404, { error: `Unknown API route: ${pathname}` });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          backend.log('error', 'api', msg);
          return sendJson(res, 400, { ok: false, error: msg });
        }
      });
    },
  };
}

async function dispatch(b: TavernBackend, cmd: string, args: Record<string, unknown>): Promise<unknown> {
  switch (cmd) {
    case 'get_snapshot':
      return b.getSnapshot();
    case 'open_vault':
      return b.openVault(String(args.path));
    case 'get_settings':
      return b.getSettings();
    case 'save_settings':
      return b.saveSettings(args.settings as AppSettings);
    case 'list_providers':
      return b.listProviders();
    case 'list_secrets':
      return b.listSecrets();
    case 'save_secret':
      return b.saveSecret(String(args.key ?? ''), String(args.value ?? ''));
    case 'delete_secret':
      return b.deleteSecret(String(args.key ?? ''));
    case 'list_connection_profiles':
      return b.listConnectionProfiles();
    case 'save_connection_profile':
      return b.saveConnectionProfile(args.profile as Partial<ConnectionProfile> & { name: string });
    case 'delete_connection_profile':
      return b.deleteConnectionProfile(String(args.id ?? ''));
    case 'activate_connection_profile':
      return b.activateConnectionProfile(String(args.id ?? ''));
    case 'test_connection':
      return b.testConnection(args.config as Partial<ModelConfig> | undefined);
    case 'list_models':
      return b.listModels(args.config as Partial<ModelConfig> | undefined);
    case 'save_global_vars':
      return b.saveGlobalVars(args.vars as Record<string, string>);
    case 'list_workspaces':
      return b.listWorkspaces();
    case 'select_workspace':
      return b.selectWorkspace(String(args.id));
    case 'create_workspace':
      return b.createWorkspace(String(args.name), String(args.description ?? ''));
    case 'save_workspace_config':
      return b.saveWorkspaceConfig(args.patch as Partial<WorkspaceConfig>);
    case 'list_workspace_files':
      return b.listWorkspaceFiles();
    case 'read_workspace_file':
      return b.readWorkspaceFile(String(args.path), (args.actor as 'user' | 'agent') ?? 'user');
    case 'write_workspace_file':
      return b.writeWorkspaceFile(String(args.path), String(args.content), (args.actor as 'user' | 'agent') ?? 'user');
    case 'delete_workspace_file':
      b.deleteWorkspaceFile(String(args.path));
      return { ok: true };
    case 'rename_workspace_file':
      return b.renameWorkspaceFile(String(args.old_path), String(args.new_path));
    case 'run_editor_agent':
      return b.runEditorAgentTask(
        String(args.instruction ?? ''),
        (args.active_file as { path: string; content: string } | null | undefined) ?? null,
      );
    // --- Workflow buttons (per-button grants, skills, roleplay output) ---
    case 'list_buttons':
      return b.listButtons();
    case 'save_button':
      return b.saveButton((args.button ?? {}) as Partial<WorkflowButton>);
    case 'delete_button':
      return b.deleteButton(String(args.button_id));
    case 'run_button':
      return b.runButton(String(args.button_id), String(args.instruction ?? ''));
    case 'list_button_history':
      return b.listButtonHistory(String(args.button_id), args.limit ? Number(args.limit) : 20);
    case 'list_editor_skills':
      return b.listEditorSkills();
    case 'set_editor_skill_active':
      return b.setEditorSkillActive(String(args.name), args.active === true);
    case 'list_tools':
      return b.listToolLibrary();
    case 'save_tool':
      return b.saveToolText(String(args.text ?? ''));
    case 'delete_tool':
      return b.deleteTool(String(args.name));
    case 'set_editor_tool_active':
      return b.setEditorToolActive(String(args.name), args.active === true);
    case 'list_roleplay':
      return b.listRoleplay();
    // --- Harness (per-chat chat_history.json + r/w grants) ---
    case 'get_harness':
      return b.getHarness(args.chat_id ? String(args.chat_id) : undefined);
    case 'set_file_permission':
      return b.setFilePermission(
        String(args.path),
        String(args.permission),
        args.chat_id ? String(args.chat_id) : undefined,
        (args.actor as 'user' | 'agent') ?? 'user',
      );
    case 'cycle_file_permission':
      return b.cycleFilePermission(
        String(args.path),
        (args.axis === 'w' ? 'w' : 'r') as 'r' | 'w',
        args.chat_id ? String(args.chat_id) : undefined,
      );
    case 'set_folder_permission':
      return b.setFolderPermission(
        String(args.folder),
        String(args.permission),
        args.chat_id ? String(args.chat_id) : undefined,
        (args.actor as 'user' | 'agent') ?? 'user',
      );
    case 'pin_harness_file':
      return b.pinHarnessFile(String(args.path), args.pinned !== false, args.chat_id ? String(args.chat_id) : undefined);
    case 'add_harness_file':
      return b.addHarnessFile(
        String(args.path),
        args.permission ? String(args.permission) : 'r-',
        args.chat_id ? String(args.chat_id) : undefined,
        (args.actor as 'user' | 'agent') ?? 'user',
        args.rationale ? String(args.rationale) : undefined,
      );
    case 'remove_harness_file':
      return b.removeHarnessFile(String(args.path), args.chat_id ? String(args.chat_id) : undefined);
    case 'save_harness_settings':
      return b.saveHarnessSettings((args.patch ?? {}) as HarnessSettingsPatch, args.chat_id ? String(args.chat_id) : undefined);
    case 'compact_harness':
      return b.compactHarness(args.chat_id ? String(args.chat_id) : undefined);
    case 'auto_select_harness':
      return b.autoSelectHarness(String(args.instruction ?? ''), args.chat_id ? String(args.chat_id) : undefined);
    case 'propagate_harness_grants':
      return b.propagateHarnessGrants(args.chat_id ? String(args.chat_id) : undefined);
    case 'create_chat':
      return b.createChat(args.name ? String(args.name) : undefined, args.activate !== false);
    case 'select_chat':
      return b.selectChat(String(args.chat_id));
    case 'list_categories':
      return b.listCategories();
    case 'create_category':
      return b.createCategory(String(args.name));
    case 'list_cards':
      return b.listCards(args.category ? String(args.category) : undefined, (args.source as 'library' | 'workspace') ?? 'library');
    case 'get_card':
      return b.getCard(String(args.category), String(args.id), (args.source as 'library' | 'workspace') ?? 'library');
    case 'create_card':
      return b.createCard(String(args.category), String(args.name), (args.source as 'library' | 'workspace') ?? 'library');
    case 'save_card':
      return b.saveCard(args.card as CardManifest, (args.source as 'library' | 'workspace') ?? 'library');
    case 'delete_card':
      b.deleteCard(String(args.category), String(args.id), (args.source as 'library' | 'workspace') ?? 'library');
      return { ok: true };
    case 'duplicate_card':
      return b.duplicateCard(String(args.category), String(args.id), (args.source as 'library' | 'workspace') ?? 'library');
    case 'copy_card_to_workspace':
      return b.copyCardToWorkspace(String(args.category), String(args.id), args.overwrite !== false);
    case 'import_st_card_json':
      return b.importStCardJson(args.raw as Record<string, unknown>, args.category ? String(args.category) : 'characters');
    case 'import_st_card_png':
      return b.importStCardPng(String(args.png_base64), args.category ? String(args.category) : 'characters');
    case 'export_st_card':
      return b.exportStCard(String(args.category), String(args.id), (args.source as 'library' | 'workspace') ?? 'library');
    case 'list_lorebooks':
      return b.listLorebooks();
    case 'save_lorebook':
      return b.saveLorebook(args.book as Lorebook);
    case 'import_st_lorebook':
      return b.importStLorebookJson(args.raw as Record<string, unknown>, args.name ? String(args.name) : undefined);
    case 'export_st_lorebook':
      return b.exportStLorebookJson(String(args.id));
    case 'list_presets':
      return b.listPresets();
    case 'save_preset':
      return b.savePreset(args.preset as PromptPreset);
    case 'list_chats':
      return b.listChats();
    case 'get_transcript':
      return b.getTranscript(args.chat_id ? String(args.chat_id) : undefined, args.branch_id ? String(args.branch_id) : undefined);
    case 'add_message':
      return b.addMessage(
        args.role as 'system' | 'user' | 'assistant',
        String(args.speaker),
        String(args.content),
        args.chat_id ? String(args.chat_id) : undefined,
        args.branch_id ? String(args.branch_id) : undefined,
      );
    case 'revise_message':
      return b.reviseMessage(
        String(args.message_id),
        String(args.content),
        args.reason ? String(args.reason) : undefined,
        args.chat_id ? String(args.chat_id) : undefined,
        args.branch_id ? String(args.branch_id) : undefined,
      );
    case 'select_revision':
      return b.selectRevision(
        String(args.message_id),
        Number(args.rev_index),
        args.chat_id ? String(args.chat_id) : undefined,
        args.branch_id ? String(args.branch_id) : undefined,
      );
    case 'delete_message':
      return b.deleteMessage(
        String(args.message_id),
        Boolean(args.deleted),
        args.chat_id ? String(args.chat_id) : undefined,
        args.branch_id ? String(args.branch_id) : undefined,
      );
    case 'create_branch':
      return b.createBranch(
        String(args.name),
        args.fork_message_id ? String(args.fork_message_id) : null,
        args.chat_id ? String(args.chat_id) : undefined,
        args.from_branch_id ? String(args.from_branch_id) : undefined,
      );
    case 'preview_macros':
      return b.previewMacros(String(args.template ?? ''), typeof args.seed === 'number' ? args.seed : undefined);
    case 'assemble_prompt':
      return b.assembleCurrentPrompt(args.input ? String(args.input) : '');
    case 'list_proposals':
      return b.proposals;
    case 'apply_proposal':
      return b.applyProposal(String(args.id));
    case 'reject_proposal':
      return b.rejectProposal(String(args.id));
    case 'undo_proposal':
      return b.undoProposal(String(args.id));
    case 'list_trace':
      return b.trace;
    case 'list_subagents':
      return b.subagents;
    case 'create_subagent':
      return b.createSubagent({
        title: String(args.title ?? 'Scratch Subagent'),
        task_prompt: String(args.task_prompt ?? ''),
        selected_text: String(args.selected_text ?? ''),
        message_ids: Array.isArray(args.message_ids) ? args.message_ids.map(String) : [],
        entity_refs: Array.isArray(args.entity_refs) ? args.entity_refs.map(String) : [],
        read_workspace: args.read_workspace !== false,
        propose_edits: args.propose_edits !== false,
      });
    case 'run_subagent':
      return b.runSubagent(String(args.id), args.task_prompt ? String(args.task_prompt) : undefined);
    case 'get_logs':
      return b.logs;
    case 'run_command':
      return b.runCommand(String(args.line ?? ''));
    default:
      throw new Error(`Unknown IPC command: ${cmd}`);
  }
}
