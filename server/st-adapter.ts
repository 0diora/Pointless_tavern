import type { CardManifest, CardSection, ImportReport, Lorebook, LoreEntry } from '../src/types/domain.ts';

/**
 * SillyTavern Compatibility Adapter (import/export only — never core internal format).
 * Supports:
 *  - Character Card v2 JSON (chara_card_v2 / v1 fallback)
 *  - Character Card v2/v3 PNG (tEXt chunks: "chara" / "ccv3", base64 JSON)
 *  - World Info / Lorebook JSON
 */

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

export function slugify(input: string): string {
  return (
    input
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64) || 'untitled-card'
  );
}

/** Extract `chara` or `ccv3` tEXt payload from a PNG Buffer. */
export function extractStJsonFromPng(pngBuf: Buffer): { json: Record<string, unknown>; keyword: string } {
  if (pngBuf.length < 8 || !pngBuf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error('Invalid PNG signature');
  }
  let offset = 8;
  const found: Record<string, string> = {};
  while (offset + 8 <= pngBuf.length) {
    const length = pngBuf.readUInt32BE(offset);
    const type = pngBuf.subarray(offset + 4, offset + 8).toString('ascii');
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > pngBuf.length) break;
    if (type === 'tEXt') {
      const data = pngBuf.subarray(dataStart, dataEnd);
      const nulIdx = data.indexOf(0);
      if (nulIdx > 0) {
        const keyword = data.subarray(0, nulIdx).toString('latin1');
        const value = data.subarray(nulIdx + 1).toString('latin1');
        if (keyword === 'chara' || keyword === 'ccv3') {
          found[keyword] = value;
        }
      }
    }
    offset = dataEnd + 4;
    if (type === 'IEND') break;
  }
  const keyword = found.ccv3 ? 'ccv3' : found.chara ? 'chara' : '';
  if (!keyword) {
    throw new Error('No SillyTavern chara/ccv3 tEXt chunk found in PNG');
  }
  const decoded = Buffer.from(found[keyword], 'base64').toString('utf8');
  return { json: JSON.parse(decoded) as Record<string, unknown>, keyword };
}

/** Embed `chara` tEXt chunk right before IEND (useful for exporting & unit testing). */
export function embedStJsonInPng(pngBuf: Buffer, payload: Record<string, unknown>, keyword = 'chara'): Buffer {
  if (pngBuf.length < 8 || !pngBuf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error('Invalid PNG signature');
  }
  const b64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64');
  const textData = Buffer.concat([Buffer.from(keyword, 'latin1'), Buffer.from([0]), Buffer.from(b64, 'latin1')]);
  const typeBuf = Buffer.from('tEXt', 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(textData.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, textData])), 0);
  const chunk = Buffer.concat([lenBuf, typeBuf, textData, crcBuf]);

  // Insert before IEND with bounds validation against malformed chunk lengths
  let offset = 8;
  while (offset + 8 <= pngBuf.length) {
    const length = pngBuf.readUInt32BE(offset);
    const type = pngBuf.subarray(offset + 4, offset + 8).toString('ascii');
    const nextOffset = offset + 12 + length;
    if (nextOffset < offset || nextOffset > pngBuf.length) {
      throw new Error(`Malformed PNG chunk "${type}" at offset ${offset} (length ${length})`);
    }
    if (type === 'IEND') {
      return Buffer.concat([pngBuf.subarray(0, offset), chunk, pngBuf.subarray(offset)]);
    }
    offset = nextOffset;
  }
  return Buffer.concat([pngBuf, chunk]);
}

/** Create a minimal valid 1x1 PNG buffer (used in tests or fallback export). */
export function createMinimalPng(): Buffer {
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(1, 0);
  ihdrData.writeUInt32BE(1, 4);
  ihdrData[8] = 8; // bit depth
  ihdrData[9] = 2; // RGB
  const mkChunk = (type: string, data: Buffer) => {
    const t = Buffer.from(type, 'ascii');
    const l = Buffer.alloc(4);
    l.writeUInt32BE(data.length, 0);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([l, t, data, c]);
  };
  // zlib-compressed single scanline (0, 24, 30, 38)
  const idat = Buffer.from([0x78, 0x9c, 0x63, 0x10, 0x16, 0x13, 0x03, 0x00, 0x00, 0x6d, 0x00, 0x57]);
  return Buffer.concat([PNG_SIGNATURE, mkChunk('IHDR', ihdrData), mkChunk('IDAT', idat), mkChunk('IEND', Buffer.alloc(0))]);
}

function asStr(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

export function importStCharacterV2(raw: Record<string, unknown>, category = 'characters'): ImportReport<CardManifest> {
  const warnings: string[] = [];
  const isV2 = raw.spec === 'chara_card_v2' || raw.spec === 'chara_card_v3';
  const data = (isV2 && raw.data && typeof raw.data === 'object' ? raw.data : raw) as Record<string, unknown>;
  const name = asStr(data.name) || 'Imported Character';
  const now = new Date().toISOString();
  const sections: CardSection[] = [];

  const pushSection = (
    id: string,
    title: string,
    type: CardSection['type'],
    content: string,
    role: NonNullable<CardSection['prompt']>['role'],
    priority: number,
    include = true,
  ) => {
    if (!content.trim()) return;
    sections.push({
      id,
      title,
      type,
      content,
      prompt: { include_in_prompt: include, priority, role, activation: { always: include } },
    });
  };

  pushSection('sec_description', 'Description', 'markdown', asStr(data.description), 'description', 100, true);
  pushSection('sec_personality', 'Personality', 'markdown', asStr(data.personality), 'personality', 90, true);
  pushSection('sec_scenario', 'Scenario', 'markdown', asStr(data.scenario), 'scenario', 85, true);
  pushSection('sec_greeting', 'First Message', 'markdown', asStr(data.first_mes), 'greeting', 50, false);

  if (Array.isArray(data.alternate_greetings)) {
    data.alternate_greetings.forEach((g, idx) => {
      pushSection(`sec_alt_greeting_${idx + 1}`, `Alternate Greeting ${idx + 1}`, 'markdown', asStr(g), 'greeting', 45 - idx, false);
    });
  }

  pushSection('sec_examples', 'Dialogue Examples', 'chat_examples', asStr(data.mes_example), 'examples', 40, true);
  pushSection('sec_sys_prompt', 'System Prompt Override', 'markdown', asStr(data.system_prompt), 'system_override', 110, true);
  pushSection('sec_post_history', 'Post-History Instructions', 'markdown', asStr(data.post_history_instructions), 'post_history', 20, true);
  pushSection('sec_creator_notes', 'Creator Notes', 'markdown', asStr(data.creator_notes), 'notes', 10, false);

  const extensions = (data.extensions && typeof data.extensions === 'object' ? data.extensions : {}) as Record<string, unknown>;
  const depthPrompt = extensions.depth_prompt as { prompt?: string; depth?: number } | undefined;
  if (depthPrompt?.prompt) {
    sections.push({
      id: 'sec_depth_prompt',
      title: 'Depth Prompt Note',
      type: 'markdown',
      content: depthPrompt.prompt,
      prompt: {
        include_in_prompt: true,
        priority: 30,
        role: 'depth_note',
        depth: typeof depthPrompt.depth === 'number' ? depthPrompt.depth : 4,
      },
    });
  }

  if (data.character_book && typeof data.character_book === 'object') {
    sections.push({
      id: 'sec_character_book',
      title: 'Embedded Character Book',
      type: 'json',
      content: JSON.stringify(data.character_book, null, 2),
      prompt: { include_in_prompt: false, priority: 15, role: 'lore' },
    });
    warnings.push('Imported embedded character_book as a JSON section; convert to a workspace lorebook for keyword triggering.');
  }

  // Rehydrate custom sections if previously exported from Pointless Tavern
  const extraSections = extensions.pointless_tavern_sections;
  if (Array.isArray(extraSections)) {
    for (const extra of extraSections) {
      if (extra && typeof extra === 'object') {
        const s = extra as CardSection;
        sections.push(s);
      }
    }
  }

  const tags = Array.isArray(data.tags) ? data.tags.map((t) => String(t)).filter(Boolean) : [];
  if (!isV2) warnings.push('Source JSON did not declare spec="chara_card_v2"; imported via v1 field mapping.');

  const card: CardManifest = {
    id: slugify(name),
    name,
    category,
    tags,
    version: asStr(data.character_version) || '1.0.0',
    creator: asStr(data.creator) || undefined,
    sections,
    extensions: Object.keys(extensions).length ? extensions : undefined,
    created_at: now,
    updated_at: now,
  };

  return { item: card, warnings, format: isV2 ? String(raw.spec) : 'chara_card_v1' };
}

export function exportStCharacterV2(card: CardManifest): { payload: Record<string, unknown>; warnings: string[] } {
  const warnings: string[] = [];
  const mappedIds = new Set<string>();
  const getByRole = (role: string): string => {
    const match = card.sections.find((s) => s.prompt?.role === role && !mappedIds.has(s.id));
    if (!match) return '';
    mappedIds.add(match.id);
    return match.content;
  };

  const description = getByRole('description');
  const personality = getByRole('personality');
  const scenario = getByRole('scenario');
  const first_mes = getByRole('greeting');
  const alternate_greetings: string[] = [];
  for (const s of card.sections) {
    if (s.prompt?.role === 'greeting' && !mappedIds.has(s.id)) {
      mappedIds.add(s.id);
      alternate_greetings.push(s.content);
    }
  }
  const mes_example = getByRole('examples');
  const system_prompt = getByRole('system_override');
  const post_history_instructions = getByRole('post_history');
  const creator_notes = getByRole('notes');
  const depthSection = card.sections.find((s) => s.prompt?.role === 'depth_note' && !mappedIds.has(s.id));
  if (depthSection) mappedIds.add(depthSection.id);

  const extensions: Record<string, unknown> = { ...(card.extensions ?? {}) };
  if (depthSection) {
    extensions.depth_prompt = {
      prompt: depthSection.content,
      depth: depthSection.prompt?.depth ?? 4,
      role: 'system',
    };
  }

  const unmapped = card.sections.filter((s) => !mappedIds.has(s.id));
  if (unmapped.length > 0) {
    extensions.pointless_tavern_sections = unmapped;
    warnings.push(
      `${unmapped.length} custom section(s) (${unmapped.map((s) => `"${s.title}"`).join(', ')}) have no ST v2 slot and were preserved in extensions.pointless_tavern_sections.`,
    );
  }

  return {
    payload: {
      spec: 'chara_card_v2',
      spec_version: '2.0',
      data: {
        name: card.name,
        description,
        personality,
        scenario,
        first_mes,
        mes_example,
        creator_notes,
        system_prompt,
        post_history_instructions,
        alternate_greetings,
        tags: card.tags,
        creator: card.creator ?? 'Pointless Tavern',
        character_version: card.version ?? '1.0.0',
        extensions,
      },
    },
    warnings,
  };
}

export function importStLorebook(raw: Record<string, unknown>, fallbackName = 'Imported Lorebook'): ImportReport<Lorebook> {
  const warnings: string[] = [];
  const rawEntries = raw.entries;
  const entriesList: Record<string, unknown>[] = Array.isArray(rawEntries)
    ? (rawEntries as Record<string, unknown>[])
    : rawEntries && typeof rawEntries === 'object'
      ? Object.values(rawEntries as Record<string, Record<string, unknown>>)
      : [];

  if (!entriesList.length) warnings.push('Lorebook contained no entries.');

  const entries: LoreEntry[] = entriesList.map((e, idx) => {
    const keys = Array.isArray(e.key)
      ? e.key.map(String)
      : Array.isArray(e.keys)
        ? e.keys.map(String)
        : [];
    const secondary = Array.isArray(e.keysecondary)
      ? e.keysecondary.map(String)
      : Array.isArray(e.secondary_keys)
        ? e.secondary_keys.map(String)
        : undefined;
    const posRaw = e.position;
    const position: LoreEntry['position'] =
      posRaw === 1 || posRaw === 'after_char'
        ? 'after_char'
        : posRaw === 4 || posRaw === 'depth'
          ? 'depth'
          : 'before_char';
    return {
      id: `lore_${e.uid ?? e.id ?? idx}`,
      keys,
      secondary_keys: secondary,
      comment: asStr(e.comment) || asStr(e.name) || `Entry ${idx + 1}`,
      content: asStr(e.content),
      enabled: e.disable !== undefined ? !Boolean(e.disable) : e.enabled !== undefined ? Boolean(e.enabled) : true,
      constant: Boolean(e.constant),
      insertion_order: typeof e.order === 'number' ? e.order : typeof e.insertion_order === 'number' ? e.insertion_order : 100 - idx,
      selective: Boolean(e.selective),
      case_sensitive: Boolean(e.caseSensitive ?? e.case_sensitive),
      position,
      depth: typeof e.depth === 'number' ? e.depth : undefined,
    };
  });

  const name = asStr(raw.name) || fallbackName;
  return {
    item: {
      id: slugify(name),
      name,
      description: asStr(raw.description) || undefined,
      entries,
      updated_at: new Date().toISOString(),
    },
    warnings,
    format: 'st_world_info',
  };
}

export function exportStLorebook(book: Lorebook): Record<string, unknown> {
  const entries: Record<string, unknown> = {};
  book.entries.forEach((e, idx) => {
    entries[String(idx)] = {
      uid: idx,
      key: e.keys,
      keysecondary: e.secondary_keys ?? [],
      comment: e.comment,
      content: e.content,
      constant: Boolean(e.constant),
      selective: Boolean(e.selective),
      order: e.insertion_order,
      position: e.position === 'after_char' ? 1 : e.position === 'depth' ? 4 : 0,
      disable: !e.enabled,
      caseSensitive: Boolean(e.case_sensitive),
      depth: e.depth ?? 4,
    };
  });
  return { name: book.name, description: book.description ?? '', entries };
}
