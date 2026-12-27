import { describe, expect, it } from 'vitest';
import fixtureCard from './fixtures/sample-st-v2-card.json';
import fixtureLore from './fixtures/sample-st-lorebook.json';
import {
  createMinimalPng,
  embedStJsonInPng,
  exportStCharacterV2,
  exportStLorebook,
  extractStJsonFromPng,
  importStCharacterV2,
  importStLorebook,
} from '../server/st-adapter.ts';

describe('SillyTavern import/export adapters', () => {
  it('imports ST chara_card_v2 JSON into universal sections and warns about character_book', () => {
    const report = importStCharacterV2(fixtureCard as unknown as Record<string, unknown>, 'characters');
    expect(report.item.name).toBe('Capt. Ivo Vane');
    expect(report.item.sections.some((s) => s.prompt?.role === 'description')).toBe(true);
    expect(report.item.sections.some((s) => s.prompt?.role === 'greeting' && s.title === 'Alternate Greeting 1')).toBe(true);
    expect(report.warnings.some((w) => w.includes('character_book'))).toBe(true);
  });

  it('round-trips ST chara_card_v2 via PNG tEXt chunk and warns on custom unmapped sections', () => {
    const png = embedStJsonInPng(createMinimalPng(), fixtureCard as unknown as Record<string, unknown>, 'chara');
    const extracted = extractStJsonFromPng(png);
    expect(extracted.keyword).toBe('chara');
    const imported = importStCharacterV2(extracted.json);

    imported.item.sections.push({
      id: 'sec_widget',
      title: 'Interactive Radar',
      type: 'html',
      content: '<div>radar</div>',
    });

    const exported = exportStCharacterV2(imported.item);
    expect(exported.payload.spec).toBe('chara_card_v2');
    expect(exported.warnings.length).toBeGreaterThan(0);
    expect(exported.warnings.some((w) => w.includes('Interactive Radar'))).toBe(true);
  });

  it('imports and exports ST World Info / Lorebook JSON', () => {
    const report = importStLorebook(fixtureLore as unknown as Record<string, unknown>);
    expect(report.item.entries).toHaveLength(2);
    expect(report.item.entries[0].enabled).toBe(true);
    expect(report.item.entries[0].position).toBe('after_char');
    expect(report.item.entries[1].enabled).toBe(false);

    const exported = exportStLorebook(report.item) as { entries: Record<string, { disable: boolean }> };
    expect(exported.entries['1'].disable).toBe(true);
  });
});
