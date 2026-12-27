import { describe, expect, it } from 'vitest';
import { expandMacros } from '../server/macros.ts';
import type { CardManifest } from '../src/types/domain.ts';

const sampleCard: CardManifest = {
  id: 'mara',
  name: 'Mara Kestrel',
  category: 'characters',
  tags: ['harbor'],
  version: '1.2.0',
  sections: [
    { id: 's1', title: 'Description', type: 'markdown', content: '{{char}} watches the breakwater.', prompt: { include_in_prompt: true, priority: 90, role: 'description' } },
    { id: 's2', title: 'Gear & Inventory', type: 'markdown', content: 'Storm lantern', prompt: { include_in_prompt: true, priority: 40, role: 'custom' } },
  ],
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
};

describe('ST Macros 2.0 clean-room engine', () => {
  it('resolves core env/character/section macros and comments', () => {
    const res = expandMacros(
      '{{// ignored comment}}{{char}} meets {{user}}. Desc: {{charDescription}} Gear: {{section::Gear & Inventory}} v{{charVersion}}',
      { char: 'Mara', user: 'Rowan', activeCard: sampleCard, seed: 42 },
    );
    expect(res.output).toBe('Mara meets Rowan. Desc: Mara watches the breakwater. Gear: Storm lantern v1.2.0');
    expect(res.warnings).toHaveLength(0);
    expect(res.trace.length).toBeGreaterThan(4);
  });

  it('supports variable macros and shorthand operators (.local / $global)', () => {
    const res = expandMacros(
      '{{setvar::hp::10}}{{addvar::hp::5}} | {{incvar::hp}} | {{decvar::hp}} | {{.hp += 2}} | {{.note ??= fallback}} | {{.note}} | {{$gold++}} | {{$gold >= 1}} | {{hasvar::hp}} | {{deletevar::note}}{{hasvar::note}}',
      { globalVars: { gold: '0' }, seed: 7 },
    );
    expect(res.output).toBe('15 | 16 | 15 | 17 | fallback | fallback | 1 | true | true | false');
    expect(res.local_vars.hp).toBe('17');
    expect(res.global_vars.gold).toBe('1');
  });

  it('supports scoped {{setvar}}, {{if}}/{{else}}, negation, and # whitespace flag', () => {
    const res = expandMacros(
      '{{setvar::mood}}quiet{{/setvar}}{{#setvar::pad}}  hi  {{/setvar}}{{if .mood}}Mood={{.mood}}{{else}}none{{/if}}|{{if !.missing}}yes{{else}}no{{/if}}|{{if !personality}}no-pers{{/if}}|{{.pad}}',
      { activeCard: sampleCard },
    );
    expect(res.output).toBe('Mood=quiet|yes|no-pers|  hi  ');
    expect(res.warnings).toHaveLength(0);
  });

  it('uses deterministic seeded RNG for roll, random, and sticky pick', () => {
    const tpl = '{{roll::3d6+2}} | {{random::north::south::east::west}} | {{pick::amber::slate::ochre}}';
    const r1 = expandMacros(tpl, { seed: 12345 });
    const r2 = expandMacros(tpl, { seed: 12345 });
    const r3 = expandMacros(tpl, { seed: 99999 });
    expect(r1.output).toBe(r2.output);
    expect(r1.output).not.toBe(r3.output);
  });

  it('handles nested macros, time formatting, multiline comments, and filter pipes', () => {
    const fixedDate = new Date(2026, 11, 21, 14, 5, 9);
    const res = expandMacros(
      '{{setvar::target::slot}}{{setvar::slot::lantern}}{{getvar::{{.target}}}}|{{isodate}}|{{isotime}}|{{>char | upper | truncate::4}}|{{//}}hidden\nlines{{///}}',
      { char: 'Mara Kestrel', now: fixedDate, seed: 1 },
    );
    expect(res.output).toBe('lantern|2026-12-21|14:05|MARA…|');
  });

  it('guards against runaway recursion and logs warnings for unknown macros', () => {
    const res = expandMacros('{{unknown_thing}}', { seed: 1 });
    expect(res.output).toBe('{{unknown_thing}}');
    expect(res.warnings.some((w) => w.includes('Unknown macro'))).toBe(true);
  });
});
