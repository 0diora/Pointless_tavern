import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { TavernBackend } from '../server/backend.ts';
import { parseSkillMarkdown, skillsPromptBlock, slugSkillName } from '../server/editor-skills.ts';

const tmpDirs: string[] = [];
function makeBackend(): { b: TavernBackend; vault: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-skills-'));
  tmpDirs.push(dir);
  fs.cpSync(path.resolve(process.cwd(), 'user/data'), dir, { recursive: true });
  fs.rmSync(path.join(dir, 'skills'), { recursive: true, force: true });
  fs.rmSync(path.join(dir, 'editor-skills.json'), { force: true });
  return { b: new TavernBackend(dir), vault: dir };
}
function addSkill(vault: string, folder: string, body: string): void {
  fs.mkdirSync(path.join(vault, 'skills', folder), { recursive: true });
  fs.writeFileSync(path.join(vault, 'skills', folder, 'SKILL.md'), body, 'utf8');
}

afterEach(() => {
  while (tmpDirs.length) fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
});

describe('SKILL.md parsing', () => {
  it('reads name and description from frontmatter and keeps the body', () => {
    const s = parseSkillMarkdown('---\nname: "My Skill"\ndescription: Does a thing\n---\nDo it.\n', 'folder');
    expect(s).toEqual({ name: 'my-skill', description: 'Does a thing', body: 'Do it.' });
  });

  it('falls back to the folder name when there is no frontmatter', () => {
    const s = parseSkillMarkdown('Just instructions.', 'Plain Folder');
    expect(s.name).toBe('plain-folder');
    expect(s.body).toBe('Just instructions.');
  });

  it('caps each skill in the prompt block', () => {
    const block = skillsPromptBlock([{ name: 'big', description: '', body: 'x'.repeat(10_000) }]);
    expect(block.length).toBeLessThan(6100);
    expect(slugSkillName('  A  B  ')).toBe('a-b');
  });
});

describe('Editor skills in the backend', () => {
  it('lists skills from the vault folder and toggles them on and off', () => {
    const { b, vault } = makeBackend();
    addSkill(vault, 'tidy', '---\nname: tidy\ndescription: t\n---\nTidy.');
    addSkill(vault, 'checker', '---\nname: checker\ndescription: c\n---\nCheck.');
    expect(b.listEditorSkills().map((s) => [s.name, s.active])).toEqual([
      ['checker', false],
      ['tidy', false],
    ]);

    b.setEditorSkillActive('tidy', true);
    expect(b.activeEditorSkillsBlock()).toContain('## Skill: tidy');
    expect(b.activeEditorSkillsBlock()).not.toContain('Check.');

    b.setEditorSkillActive('tidy', false);
    expect(b.activeEditorSkillsBlock()).toBe('');
    expect(() => b.setEditorSkillActive('missing', true)).toThrow(/not found/);
  });
});
