import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { TavernBackend } from '../server/backend.ts';
import smokeFixture from './fixtures/scripted-rp-smoke.json';
import { assertToolAllowed, makeUnifiedDiff } from '../server/tools.ts';
import { assemblePrompt } from '../server/prompt-assembler.ts';
import { createMinimalPng, embedStJsonInPng } from '../server/st-adapter.ts';

const tmpDirs: string[] = [];
function copySampleVault(): TavernBackend {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-smoke-'));
  tmpDirs.push(dir);
  fs.cpSync(path.resolve(process.cwd(), 'user/data'), dir, { recursive: true });
  return new TavernBackend(dir);
}

afterEach(() => {
  while (tmpDirs.length) fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
});

describe('Prompt assembler, scripted RP smoke fixture, tools & opt-in shell gating', () => {
  it('runs scripted RP smoke fixture with lore retrieval and mock streaming', async () => {
    const b = copySampleVault();
    for (const turn of smokeFixture.turns) {
      let streamed = '';
      let lastPromptLore: string[] = [];
      await b.streamChatTurn(
        turn.user,
        (event, data) => {
          if (event === 'token') streamed += (data as { text: string }).text;
          if (event === 'prompt') lastPromptLore = (data as { activated_lore: string[] }).activated_lore;
        },
        'rp',
      );
      if (turn.expect_lore_contains) {
        for (const expected of turn.expect_lore_contains) {
          expect(lastPromptLore).toContain(expected);
        }
      }
      expect(streamed.toLowerCase()).toContain(turn.expect_reply_includes);
    }
  });

  it('blocks raw shell and web fetch unless explicitly opted in', () => {
    expect(assertToolAllowed('run_shell', { allow_shell_tool: false, allow_web_fetch: false }).allowed).toBe(false);
    expect(assertToolAllowed('fetch_url', { allow_shell_tool: false, allow_web_fetch: false }).allowed).toBe(false);
    expect(assertToolAllowed('create_card', { allow_shell_tool: false, allow_web_fetch: false }).allowed).toBe(true);
    expect(assertToolAllowed('run_shell', { allow_shell_tool: true, allow_web_fetch: false }).allowed).toBe(true);

    const b = copySampleVault();
    const res = b.runCommand('/sh echo hacked');
    expect(res.output).toMatch(/opt-in only/i);
  });

  it('creates, approves, and undoes typed agent tool proposals via diff queue', async () => {
    const b = copySampleVault();
    const proposal = await b.runAgentTurn('Create card "Old Watchman" in characters');
    expect(proposal).not.toBeNull();
    expect(proposal!.tool_name).toBe('create_card');
    expect(proposal!.status).toBe('pending');
    expect(proposal!.diff).toContain('+');

    b.applyProposal(proposal!.id);
    expect(b.listCards('characters', 'workspace').some((c) => c.id === 'old-watchman')).toBe(true);

    b.undoProposal(proposal!.id);
    expect(b.listCards('characters', 'workspace').some((c) => c.id === 'old-watchman')).toBe(false);
  });

  it('proposes, applies, and undoes file diffs from the Editor-mode Agent dock', async () => {
    const b = copySampleVault();
    const res = await b.runEditorAgentTask('Draft an outline in notes/chapter-1.md');
    expect(res.proposal).not.toBeNull();
    expect(res.proposal!.tool_name).toBe('write_file');
    expect(res.proposal!.target_path).toBe('notes/chapter-1.md');

    b.applyProposal(res.proposal!.id);
    const saved = b.readWorkspaceFile('notes/chapter-1.md');
    expect(saved).toContain('chapter-1');

    // Regression: undoing a newly created file (before_content === null) must delete it
    b.undoProposal(res.proposal!.id);
    expect(fs.existsSync(b.resolveSafe(path.join(b.vaultRoot, 'workspaces/iron-harbor-chronicle'), 'notes/chapter-1.md'))).toBe(false);
  });

  it('rejects sibling-directory prefix escapes in resolveSafe and clears stale proposals on workspace switch', async () => {
    const b = copySampleVault();
    const root = path.join(b.vaultRoot, 'workspaces/iron-harbor-chronicle');
    expect(() => b.resolveSafe(root, `${root}-evil/secret.txt`)).toThrow(/escape/i);

    await b.runEditorAgentTask('Draft notes/stale.md');
    expect(b.proposals.length).toBeGreaterThan(0);

    const other = b.createWorkspace('Second Workspace');
    b.selectWorkspace(other.id);
    expect(b.proposals).toHaveLength(0);
  });

  it('omits chat history when the chat_history preset block is disabled', () => {
    const b = copySampleVault();
    const preset = b.listPresets()[0];
    const noHistoryPreset = {
      ...preset,
      blocks: preset.blocks.map((blk) => (blk.kind === 'chat_history' ? { ...blk, enabled: false } : blk)),
    };
    const res = assemblePrompt({
      preset: noHistoryPreset,
      workspaceCards: [],
      activeCard: null,
      lorebooks: [],
      messages: b.getTranscript().messages,
      userName: 'Rowan',
      persona: '',
      rollingSummary: '',
      localVars: {},
      globalVars: {},
      modelName: 'mock',
      seed: 1,
    });
    expect(res.messages.some((m) => m.id.startsWith('hist_'))).toBe(false);
  });

  it('emits minimal LCS unified diffs and rejects malformed PNG chunk lengths', () => {
    const diff = makeUnifiedDiff('a.txt', 'line1\nline2\nline3\nline4', 'inserted\nline1\nline2\nline3\nline4');
    expect(diff).toContain('+inserted');
    expect(diff).not.toContain('-line1');
    expect(diff).not.toContain('-line4');

    const bad = Buffer.from(createMinimalPng());
    // Corrupt IHDR chunk length to exceed file length
    bad.writeUInt32BE(0x7fffffff, 8);
    expect(() => embedStJsonInPng(bad, { name: 'bad' })).toThrow(/Malformed PNG chunk/i);
  });
});
