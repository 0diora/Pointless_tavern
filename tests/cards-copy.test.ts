import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { TavernBackend } from '../server/backend.ts';

const tmpDirs: string[] = [];
function makeBackend(): TavernBackend {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-cards-'));
  tmpDirs.push(dir);
  const b = new TavernBackend(dir);
  b.createWorkspace('Test Harbor');
  return b;
}

afterEach(() => {
  while (tmpDirs.length) {
    fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Dynamic categories, universal cards & copy-to-workspace isolation', () => {
  it('discovers arbitrary folder categories added on disk', () => {
    const b = makeBackend();
    expect(b.listCategories()).toEqual(['characters', 'worlds', 'scenarios']);
    fs.mkdirSync(path.join(b.vaultRoot, 'cards', 'monsters'), { recursive: true });
    fs.mkdirSync(path.join(b.vaultRoot, 'cards', 'artifacts'), { recursive: true });
    expect(b.listCategories()).toEqual(['characters', 'worlds', 'scenarios', 'artifacts', 'monsters']);
  });

  it('deep-copies card bundles into workspace without modifying the library original', () => {
    const b = makeBackend();
    const libCard = b.createCard('characters', 'Tess Mercer', 'library');
    libCard.sections.push({
      id: 'sec_custom',
      title: 'Custom Notes',
      type: 'yaml',
      content: 'allegiance: guild',
      prompt: { include_in_prompt: false, priority: 10 },
    });
    b.saveCard(libCard, 'library');

    expect(b.listCards('characters', 'library').find((c) => c.id === 'tess-mercer')?.in_workspace).toBe(false);

    const copied = b.copyCardToWorkspace('characters', 'tess-mercer');
    expect(copied.target_path).toBe('characters/tess-mercer');
    expect(b.listCards('characters', 'library').find((c) => c.id === 'tess-mercer')?.in_workspace).toBe(true);

    // Mutate workspace copy; library original MUST remain unchanged
    const wsCard = b.getCard('characters', 'tess-mercer', 'workspace');
    wsCard.sections[0].content = 'MODIFIED ONLY IN WORKSPACE';
    b.saveCard(wsCard, 'workspace');

    const libAfter = b.getCard('characters', 'tess-mercer', 'library');
    expect(libAfter.sections[0].content).not.toContain('MODIFIED ONLY IN WORKSPACE');
    expect(b.getCard('characters', 'tess-mercer', 'workspace').sections[0].content).toBe('MODIFIED ONLY IN WORKSPACE');
  });

  it('rejects path traversal outside vault/workspace roots', () => {
    const b = makeBackend();
    expect(() => b.readWorkspaceFile('../../etc/passwd')).toThrow(/traversal/i);
  });
});
