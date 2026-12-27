import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TavernBackend } from '../server/backend.ts';
import * as llm from '../server/llm.ts';

vi.mock('../server/llm.ts', async (orig) => ({
  ...(await orig<typeof import('../server/llm.ts')>()),
  generateCompletionOnce: vi.fn(async () => 'MODEL-OUT'),
}));

const tmpDirs: string[] = [];
function makeLiveBackend(): TavernBackend {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-skill-agent-'));
  tmpDirs.push(dir);
  fs.cpSync(path.resolve(process.cwd(), 'user/data'), dir, { recursive: true });
  fs.rmSync(path.join(dir, 'editor-skills.json'), { force: true });
  const b = new TavernBackend(dir);
  // Any non-mock mode routes to a live (custom) provider; the model call itself is mocked below.
  const s = b.getSettings();
  b.saveSettings({ ...s, model: { ...s.model, mode: 'openai_compatible', base_url: 'http://127.0.0.1:9/v1' } });
  return b;
}

afterEach(() => {
  vi.mocked(llm.generateCompletionOnce).mockClear();
  while (tmpDirs.length) fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
});

describe('Editor agent with active skills', () => {
  it('sends active skill text to the model and turns a write into a reviewable proposal', async () => {
    const b = makeLiveBackend();
    b.setEditorSkillActive('markdown-tidy', true);
    vi.mocked(llm.generateCompletionOnce).mockResolvedValueOnce('# Outline\n\nTidy body');

    const res = await b.runEditorAgentTask('Draft an outline in notes/skill-test.md', null);

    expect(res.proposal?.tool_name).toBe('write_file');
    expect(res.proposal?.target_path).toBe('notes/skill-test.md');
    expect(res.proposal?.after_content).toBe('# Outline\n\nTidy body');
    expect(res.proposal?.status).toBe('pending'); // nothing is written until approved
    const systemPrompt = vi.mocked(llm.generateCompletionOnce).mock.calls[0][1];
    expect(systemPrompt).toContain('## Skill: markdown-tidy');
  });

  it('answers questions through the model with skills, and no proposal', async () => {
    const b = makeLiveBackend();
    b.setEditorSkillActive('card-json-check', true);
    vi.mocked(llm.generateCompletionOnce).mockResolvedValueOnce('Looks fine.');
    const res = await b.runEditorAgentTask('What does this workspace hold?', null);
    expect(res.reply).toBe('Looks fine.');
    expect(res.proposal).toBeNull();
    expect(vi.mocked(llm.generateCompletionOnce).mock.calls[0][1]).toContain('## Skill: card-json-check');
  });

  it('adds no skill text when no skill is active', async () => {
    const b = makeLiveBackend();
    vi.mocked(llm.generateCompletionOnce).mockResolvedValueOnce('plain');
    await b.runEditorAgentTask('What is this?', null);
    expect(vi.mocked(llm.generateCompletionOnce).mock.calls[0][1]).not.toContain('Active skills');
  });
});
