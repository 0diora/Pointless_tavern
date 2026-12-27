import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TavernBackend } from '../server/backend.ts';
import { cycleReadGrant, parseWrites, planContext, normalizeButton } from '../server/buttons.ts';
import * as llm from '../server/llm.ts';

vi.mock('../server/llm.ts', async (orig) => ({
  ...(await orig<typeof import('../server/llm.ts')>()),
  streamProviderCompletion: vi.fn(async () => 'default reply'),
}));

const tmpDirs: string[] = [];
function makeBackend(): TavernBackend {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-buttons-'));
  tmpDirs.push(dir);
  fs.cpSync(path.resolve(process.cwd(), 'user/data'), dir, { recursive: true });
  for (const ws of fs.readdirSync(path.join(dir, 'workspaces'))) {
    fs.rmSync(path.join(dir, 'workspaces', ws, 'buttons.json'), { force: true });
    fs.rmSync(path.join(dir, 'workspaces', ws, 'roleplay.jsonl'), { force: true });
  }
  return new TavernBackend(dir);
}
const reply = (text: string) => vi.mocked(llm.streamProviderCompletion).mockResolvedValueOnce(text);

afterEach(() => {
  while (tmpDirs.length) fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
});

describe('Workflow button model', () => {
  it('cycles the r switch off → soft → hard → off', () => {
    expect(cycleReadGrant('off')).toBe('soft');
    expect(cycleReadGrant('soft')).toBe('hard');
    expect(cycleReadGrant('hard')).toBe('off');
  });

  it('drops empty grants and rejects traversal in tree paths', () => {
    const b = normalizeButton({
      label: 'x',
      files: { 'a.md': { r: 'off', w: false }, 'b.md': { r: 'soft', w: false }, '../escape.md': { r: 'hard', w: true } },
    });
    expect(Object.keys(b.files)).toEqual(['b.md']);
  });

  it('parses a fenced writes block and keeps the rest as visible output', () => {
    const out = 'Here is the plan.\n```json\n{"writes":[{"path":"plan.txt","content":"go north"}]}\n```';
    const parsed = parseWrites(out);
    expect(parsed.writes).toEqual([{ path: 'plan.txt', content: 'go north' }]);
    expect(parsed.cleaned).toBe('Here is the plan.');
  });
});

describe('Context planning', () => {
  const file = (p: string, r: 'soft' | 'hard', tokens: number) => ({
    path: p, content: '', grant: { r, w: false }, tokens, origin: 'workspace' as const,
  });

  it('refuses the run when hard-read files do not fit', () => {
    expect(() => planContext([file('big.md', 'hard', 9000), file('x.md', 'hard', 4000)], 12000)).toThrow(/Context overfilled/);
  });

  it('keeps soft files that fit and reports the rest as dropped', () => {
    const plan = planContext([file('a.md', 'soft', 5000), file('b.md', 'soft', 5000), file('c.md', 'soft', 5000)], 12000);
    expect(plan.soft.map((f) => f.path)).toEqual(['a.md', 'b.md']);
    expect(plan.dropped).toEqual(['c.md']);
  });
});

describe('Running a button', () => {
  it('seeds Director and Novel Writer on first use', () => {
    const b = makeBackend();
    const ids = b.listButtons().map((x) => x.id);
    expect(ids).toEqual(['director', 'novel-writer']);
  });

  it('applies a write only when the button has w on that file', async () => {
    const b = makeBackend();
    const writes = '```json\n{"writes":[{"path":"plan.txt","content":"PLAN-A"},{"path":"lorebooks/harbor-factions.json","content":"{}"}]}\n```';
    reply(writes);
    const res = await b.runButton('director', 'plan the next turn');
    expect(res.writes_applied).toEqual(['plan.txt']);
    expect(res.writes_denied.map((d) => d.path)).toEqual(['lorebooks/harbor-factions.json']);
    const ws = b.getSnapshot().active_workspace!.id;
    expect(fs.readFileSync(path.join(b.vaultRoot, 'workspaces', ws, 'plan.txt'), 'utf8')).toBe('PLAN-A');
  });

  it('sends only the button’s readable files and appends roleplay output only when the switch is on', async () => {
    const b = makeBackend();
    reply('Mara lifts the lamp.');
    const nw = await b.runButton('novel-writer', '');
    expect(nw.roleplay_entry?.text).toBe('Mara lifts the lamp.');
    expect(b.listRoleplay()).toHaveLength(1);

    reply('quiet planning note');
    const dir = await b.runButton('director', '');
    expect(dir.roleplay_entry).toBeNull();
    expect(b.listRoleplay()).toHaveLength(1);
  });

  it('keeps writes outside the workspace off unless the switch is on and the path is listed', async () => {
    const b = makeBackend();
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-outside-'));
    tmpDirs.push(outside);
    const target = path.join(outside, 'note.txt');
    const block = `\`\`\`json\n{"writes":[{"path":"${target}","content":"hi"}]}\n\`\`\``;

    b.saveButton({ id: 'exporter', label: 'Exporter', allow_outside: false, outside_paths: [outside] });
    reply(block);
    const off = await b.runButton('exporter', '');
    expect(off.writes_denied[0].reason).toMatch(/outside-workspace access is off/);
    expect(fs.existsSync(target)).toBe(false);

    b.saveButton({ id: 'exporter', allow_outside: true });
    reply(block);
    const on = await b.runButton('exporter', '');
    expect(on.writes_applied).toEqual([target]);
    expect(fs.readFileSync(target, 'utf8')).toBe('hi');

    expect(() => b.saveButton({ id: 'exporter', outside_paths: ['relative/dir'] })).toThrow(/absolute/);
  });

  it('refuses a run whose hard-read files overflow the budget', async () => {
    const b = makeBackend();
    b.writeWorkspaceFile('notes/huge.md', 'lorem ipsum dolor sit amet '.repeat(3000));
    b.saveButton({ id: 'big', label: 'Big', files: { 'notes/huge.md': { r: 'hard', w: false } } });
    await expect(b.runButton('big', '')).rejects.toThrow(/Context overfilled/);
    expect(llm.streamProviderCompletion).not.toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ preset_id: 'button:big' }), expect.anything(), expect.anything(), expect.anything());
  });

  it('uses the button’s own budget and records history newest-first', async () => {
    const b = makeBackend();
    b.writeWorkspaceFile('notes/a.md', 'alpha '.repeat(400)); // ~600 tokens
    b.writeWorkspaceFile('notes/b.md', 'beta '.repeat(400));
    b.saveButton({ id: 'tight', label: 'Tight', budget_tokens: 800, files: { 'notes/a.md': { r: 'soft', w: false }, 'notes/b.md': { r: 'soft', w: false } } });
    reply('first');
    const first = await b.runButton('tight', 'one');
    expect(first.budget).toBe(800);
    expect(first.dropped.length).toBeGreaterThan(0);

    reply('second');
    await b.runButton('tight', 'two');
    const history = b.listButtonHistory('tight');
    expect(history.map((h) => h.input)).toEqual(['two', 'one']);
  });
});
