import type { CardManifest, MacroResult, MacroTraceEntry, TranscriptMessage } from '../src/types/domain.ts';

/**
 * Clean-room implementation of SillyTavern Macros 2.0 specification
 * with Pointless Tavern improvements:
 *  - Deterministic seeded RNG (mulberry32) for roll/random/pick
 *  - Full resolution trace & diagnostics
 *  - Universal card section lookup: {{section::Title}}, {{card::CardName::Title}}
 *  - Safe filter pipes using the `>` flag: {{>char | upper | truncate::12}}
 *  - Recursion & step caps to guard against runaway macro loops
 */

export interface MacroContext {
  user?: string;
  char?: string;
  group?: string[];
  muted?: string[];
  persona?: string;
  model?: string;
  input?: string;
  original?: string;
  systemPrompt?: string;
  maxPrompt?: number;
  maxContext?: number;
  maxResponse?: number;
  isMobile?: boolean;
  lastGenerationType?: string;
  extensions?: string[];
  activeCard?: CardManifest | null;
  workspaceCards?: CardManifest[];
  messages?: TranscriptMessage[];
  firstIncludedMessageId?: number;
  firstDisplayedMessageId?: number;
  localVars?: Record<string, string>;
  globalVars?: Record<string, string>;
  seed?: number;
  now?: Date;
  lastMessageAt?: Date;
  maxDepth?: number;
  maxSteps?: number;
}

const MAX_DEFAULT_DEPTH = 16;
const MAX_DEFAULT_STEPS = 512;

/** Deterministic PRNG (Mulberry32). */
export function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Stable FNV-1a 32-bit hash for sticky {{pick}} seeding. */
function hashString(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function isFalseBoolean(value: string): boolean {
  const norm = value.trim().toLowerCase();
  return norm === '' || norm === 'false' || norm === '0' || norm === 'off' || norm === 'no' || norm === 'null' || norm === 'undefined';
}

function findCardSection(card: CardManifest | null | undefined, roleOrTitle: string): string {
  if (!card) return '';
  const target = roleOrTitle.trim().toLowerCase();
  const byRole = card.sections.find((s) => s.prompt?.role?.toLowerCase() === target);
  if (byRole) return byRole.content;
  const byTitle = card.sections.find((s) => s.title.toLowerCase() === target);
  return byTitle?.content ?? '';
}

function rollDice(formulaRaw: string, rng: () => number): string | null {
  const trimmed = formulaRaw.trim().toLowerCase();
  const formula = /^\d+$/.test(trimmed) ? `1d${trimmed}` : trimmed;
  const match = formula.match(/^(\d*)d(\d+)([+-]\d+)?$/);
  if (!match) return null;
  const count = match[1] ? Number(match[1]) : 1;
  const sides = Number(match[2]);
  const mod = match[3] ? Number(match[3]) : 0;
  if (count < 1 || count > 100 || sides < 1 || sides > 10000) return null;
  let total = mod;
  for (let i = 0; i < count; i++) {
    total += Math.floor(rng() * sides) + 1;
  }
  return String(total);
}

function formatDateTime(date: Date, mode: 'time' | 'date' | 'weekday' | 'isotime' | 'isodate' | 'custom', fmt?: string): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const yyyy = date.getFullYear();
  const mm = pad(date.getMonth() + 1);
  const dd = pad(date.getDate());
  const hh = pad(date.getHours());
  const mi = pad(date.getMinutes());
  const ss = pad(date.getSeconds());
  const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  switch (mode) {
    case 'isodate':
      return `${yyyy}-${mm}-${dd}`;
    case 'isotime':
      return `${hh}:${mi}`;
    case 'weekday':
      return days[date.getDay()];
    case 'date':
      return `${months[date.getMonth()]} ${date.getDate()}, ${yyyy}`;
    case 'time': {
      const h12 = date.getHours() % 12 || 12;
      const ampm = date.getHours() >= 12 ? 'PM' : 'AM';
      return `${h12}:${mi} ${ampm}`;
    }
    case 'custom': {
      if (!fmt) return date.toISOString();
      return fmt
        .replace(/YYYY/g, String(yyyy))
        .replace(/MM/g, mm)
        .replace(/DD/g, dd)
        .replace(/HH/g, hh)
        .replace(/mm/g, mi)
        .replace(/ss/g, ss)
        .replace(/dddd/g, days[date.getDay()])
        .replace(/MMMM/g, months[date.getMonth()]);
    }
  }
}

function formatDuration(ms: number): string {
  const abs = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(abs / 86400);
  const h = Math.floor((abs % 86400) / 3600);
  const m = Math.floor((abs % 3600) / 60);
  const s = abs % 60;
  const parts: string[] = [];
  if (d) parts.push(`${d}d`);
  if (h) parts.push(`${h}h`);
  if (m) parts.push(`${m}m`);
  if (s || !parts.length) parts.push(`${s}s`);
  return parts.join(' ');
}

function applyFilters(value: string, filters: string[], warnings: string[]): string {
  let out = value;
  for (const rawFilter of filters) {
    const f = rawFilter.trim();
    if (!f) continue;
    const [name, ...rest] = f.split('::');
    const arg = rest.join('::').trim();
    switch (name.trim().toLowerCase()) {
      case 'upper':
      case 'uppercase':
        out = out.toUpperCase();
        break;
      case 'lower':
      case 'lowercase':
        out = out.toLowerCase();
        break;
      case 'trim':
        out = out.trim();
        break;
      case 'title':
        out = out.replace(/\b\w/g, (c) => c.toUpperCase());
        break;
      case 'reverse':
        out = [...out].reverse().join('');
        break;
      case 'len':
      case 'length':
        out = String(out.length);
        break;
      case 'escape':
        out = out.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        break;
      case 'truncate': {
        const n = Number(arg);
        if (Number.isFinite(n) && n >= 0 && out.length > n) {
          out = out.slice(0, Math.max(0, n)).trimEnd() + '…';
        }
        break;
      }
      default:
        warnings.push(`Unknown filter pipe: "${name}"`);
    }
  }
  return out;
}

/** Find matching closing `}}` accounting for nested `{{ ... }}`. */
function findMacroClose(input: string, openIdx: number): number {
  let depth = 0;
  let i = openIdx;
  while (i < input.length - 1) {
    if (input[i] === '{' && input[i + 1] === '{') {
      depth++;
      i += 2;
    } else if (input[i] === '}' && input[i + 1] === '}') {
      depth--;
      if (depth === 0) return i;
      i += 2;
    } else {
      i++;
    }
  }
  return -1;
}

/** Split macro body on top-level `::` (ignoring nested `{{...}}`). */
function splitTopLevel(input: string, delim: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < input.length; i++) {
    if (input[i] === '{' && input[i + 1] === '{') {
      depth++;
      i++;
    } else if (input[i] === '}' && input[i + 1] === '}') {
      depth = Math.max(0, depth - 1);
      i++;
    } else if (depth === 0 && input.startsWith(delim, i)) {
      parts.push(input.slice(start, i));
      i += delim.length - 1;
      start = i + 1;
    }
  }
  parts.push(input.slice(start));
  return parts;
}

/** Parse leading execution flags (! ? ~ > # /). Note `//` is comment macro, not closing flag. */
function parseFlags(rawInner: string): { flags: string[]; body: string } {
  const s = rawInner.trimStart();
  if (s.startsWith('//')) {
    return { flags: [], body: s };
  }
  const flags: string[] = [];
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if ('!?~>#/'.includes(ch)) {
      flags.push(ch);
      i++;
    } else if (ch === ' ' || ch === '\t') {
      if (flags.length === 0) {
        i++;
      } else {
        i++;
        break;
      }
    } else {
      break;
    }
  }
  return { flags, body: s.slice(i).trim() };
}

function getVarKey(store: Record<string, string>, name: string, key: string): string {
  const raw = store[name];
  if (!raw) return '';
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      const val = (parsed as Record<string, unknown>)[key];
      return val === undefined || val === null ? '' : typeof val === 'string' ? val : JSON.stringify(val);
    }
  } catch {
    return '';
  }
  return '';
}

function setVarKey(store: Record<string, string>, name: string, key: string, value: string): void {
  let obj: unknown;
  const raw = store[name];
  if (raw) {
    try {
      obj = JSON.parse(raw);
    } catch {
      obj = undefined;
    }
  }
  if (!obj || typeof obj !== 'object') {
    obj = /^\d+$/.test(key) ? [] : {};
  }
  if (Array.isArray(obj)) {
    obj[Number(key)] = value;
  } else {
    (obj as Record<string, unknown>)[key] = value;
  }
  store[name] = JSON.stringify(obj);
}

/** Find matching closing block `{{/name}}` accounting for nesting. */
function findClosingBlock(
  input: string,
  fromIdx: number,
  tagName: string,
): { start: number; end: number } | null {
  const lower = tagName.toLowerCase();
  const closeToken = lower === '//' ? '///' : `/${lower}`;
  let depth = 1;
  let i = fromIdx;
  while (i < input.length) {
    const open = input.indexOf('{{', i);
    if (open === -1) return null;
    const close = findMacroClose(input, open);
    if (close === -1) return null;
    const inner = input.slice(open + 2, close).trim();
    const innerLower = inner.toLowerCase();
    if (lower === '//' && innerLower === '///') {
      depth--;
      if (depth === 0) return { start: open, end: close + 2 };
    } else if (innerLower === closeToken || (innerLower.startsWith('/') && innerLower.slice(1).trim() === lower)) {
      depth--;
      if (depth === 0) return { start: open, end: close + 2 };
    } else {
      const { flags, body } = parseFlags(inner);
      if (!flags.includes('/')) {
        const parsedName = body.split(/[:\s]/)[0]?.toLowerCase();
        // Only increment depth for scoped {{if cond}} (1 arg) or matching block openers without inline value
        if (parsedName === lower) {
          if (lower === 'if') {
            const parts = splitTopLevel(body, '::');
            if (parts.length === 2) depth++;
          } else if (lower === 'setvar' || lower === 'setglobalvar') {
            const parts = splitTopLevel(body, '::');
            if (parts.length === 2) depth++;
          } else if (lower === 'trim' || lower === '//') {
            depth++;
          }
        }
      }
    }
    i = close + 2;
  }
  return null;
}

/** Split raw {{if}} content at top-level {{else}}. */
function splitOnTopLevelElse(content: string): { thenBranch: string; elseBranch?: string } {
  let depth = 0;
  let i = 0;
  while (i < content.length) {
    const open = content.indexOf('{{', i);
    if (open === -1) break;
    const close = findMacroClose(content, open);
    if (close === -1) break;
    const inner = content.slice(open + 2, close).trim();
    const { flags, body } = parseFlags(inner);
    const name = body.split(/[:\s]/)[0]?.toLowerCase();
    if (flags.includes('/') && name === 'if') {
      depth = Math.max(0, depth - 1);
    } else if (!flags.includes('/') && name === 'if') {
      if (splitTopLevel(body, '::').length === 2) depth++;
    } else if (!flags.includes('/') && name === 'else' && depth === 0) {
      return {
        thenBranch: content.slice(0, open),
        elseBranch: content.slice(close + 2),
      };
    }
    i = close + 2;
  }
  return { thenBranch: content };
}

function addValues(prev: string | undefined, delta: string): string {
  if (prev === undefined || prev === '') return delta;
  const pn = Number(prev);
  const dn = Number(delta);
  if (Number.isFinite(pn) && Number.isFinite(dn) && prev.trim() !== '' && delta.trim() !== '') {
    return String(pn + dn);
  }
  return prev + delta;
}

function compareValues(left: string, op: string, right: string): string {
  const ln = Number(left);
  const rn = Number(right);
  const bothNum = left.trim() !== '' && right.trim() !== '' && Number.isFinite(ln) && Number.isFinite(rn);
  let res = false;
  switch (op) {
    case '==':
      res = bothNum ? ln === rn : left === right;
      break;
    case '!=':
      res = bothNum ? ln !== rn : left !== right;
      break;
    case '>=':
      res = bothNum ? ln >= rn : left >= right;
      break;
    case '<=':
      res = bothNum ? ln <= rn : left <= right;
      break;
    case '>':
      res = bothNum ? ln > rn : left > right;
      break;
    case '<':
      res = bothNum ? ln < rn : left < right;
      break;
  }
  return res ? 'true' : 'false';
}

const TRIM_SENTINEL = '\u0000__PT_TRIM__\u0000';

export function expandMacros(text: string, ctx: MacroContext = {}): MacroResult {
  const seed = ctx.seed ?? 42;
  const rng = createSeededRng(seed);
  const localVars: Record<string, string> = { ...(ctx.localVars ?? {}) };
  const globalVars: Record<string, string> = { ...(ctx.globalVars ?? {}) };
  const trace: MacroTraceEntry[] = [];
  const warnings: string[] = [];
  const maxDepth = ctx.maxDepth ?? MAX_DEFAULT_DEPTH;
  const maxSteps = ctx.maxSteps ?? MAX_DEFAULT_STEPS;
  const now = ctx.now ?? new Date();
  let steps = 0;

  const evalVarShorthand = (expr: string, depth: number): { matched: boolean; value: string; name: string } => {
    const m = expr.match(/^([.$])([a-zA-Z](?:[\w-]*[\w])?)\s*(\+\+|--|\?\?=|\|\|=|\?\?|\|\||\+=|-=|==|!=|>=|<=|>|<|=)?\s*([\s\S]*)$/);
    if (!m) return { matched: false, value: '', name: '' };
    const [, prefix, varName, op, rawRhs] = m;
    const store = prefix === '$' ? globalVars : localVars;
    const scopeLabel = `${prefix}${varName}`;
    const hasKey = Object.prototype.hasOwnProperty.call(store, varName);
    const cur = store[varName] ?? '';

    if (!op) {
      return { matched: true, value: cur, name: scopeLabel };
    }
    const rhs = op === '++' || op === '--' ? '' : resolveText(rawRhs, depth + 1);
    switch (op) {
      case '++': {
        const next = String((Number(cur) || 0) + 1);
        store[varName] = next;
        return { matched: true, value: next, name: scopeLabel };
      }
      case '--': {
        const next = String((Number(cur) || 0) - 1);
        store[varName] = next;
        return { matched: true, value: next, name: scopeLabel };
      }
      case '=':
        store[varName] = rhs;
        return { matched: true, value: '', name: scopeLabel };
      case '+=': {
        const next = addValues(hasKey ? cur : undefined, rhs);
        store[varName] = next;
        return { matched: true, value: next, name: scopeLabel };
      }
      case '-=': {
        const next = String((Number(cur) || 0) - (Number(rhs) || 0));
        store[varName] = next;
        return { matched: true, value: next, name: scopeLabel };
      }
      case '??':
        return { matched: true, value: hasKey ? cur : rhs, name: scopeLabel };
      case '??=':
        if (!hasKey) store[varName] = rhs;
        return { matched: true, value: store[varName], name: scopeLabel };
      case '||':
        return { matched: true, value: !isFalseBoolean(cur) ? cur : rhs, name: scopeLabel };
      case '||=':
        if (isFalseBoolean(cur)) store[varName] = rhs;
        return { matched: true, value: store[varName], name: scopeLabel };
      case '==':
      case '!=':
      case '>=':
      case '<=':
      case '>':
      case '<':
        return { matched: true, value: compareValues(cur, op, rhs), name: scopeLabel };
      default:
        return { matched: false, value: '', name: '' };
    }
  };

  const resolveSingle = (nameRaw: string, rawArgs: string[], rawExpr: string, flags: string[], depth: number): string => {
    const name = nameRaw.toLowerCase();
    const arg = (idx: number) => resolveText(rawArgs[idx] ?? '', depth + 1);
    const activeMsgs = (ctx.messages ?? []).filter((m) => !m.deleted);
    const charName = ctx.char ?? ctx.activeCard?.name ?? 'Assistant';
    const userName = ctx.user ?? 'User';
    const groupList = ctx.group && ctx.group.length > 0 ? ctx.group : [charName];
    const mutedSet = new Set(ctx.muted ?? []);

    switch (name) {
      // --- Comments & whitespace ---
      case '//':
      case 'comment':
      case 'noop':
        return '';
      case 'space': {
        const n = rawArgs[0] ? Math.max(1, Math.min(100, Number(arg(0)) || 1)) : 1;
        return ' '.repeat(n);
      }
      case 'newline': {
        const n = rawArgs[0] ? Math.max(1, Math.min(20, Number(arg(0)) || 1)) : 1;
        return '\n'.repeat(n);
      }
      case 'trim':
        return rawArgs[0] !== undefined ? arg(0).trim() : TRIM_SENTINEL;
      case 'else':
        return '{{else}}';
      case 'reverse':
        return [...arg(0)].reverse().join('');
      case 'banned':
        return '';
      case 'outlet':
        return '';

      // --- Random & dice (deterministic seeded RNG!) ---
      case 'roll': {
        const formula = arg(0) || '1d6';
        const rolled = rollDice(formula, rng);
        if (rolled === null) {
          warnings.push(`Invalid roll formula: "${formula}"`);
          return '';
        }
        return rolled;
      }
      case 'random': {
        const items =
          rawArgs.length > 1
            ? rawArgs.map((a) => resolveText(a, depth + 1).trim()).filter(Boolean)
            : (rawArgs[0] ? resolveText(rawArgs[0], depth + 1).split(',').map((s) => s.trim()).filter(Boolean) : []);
        if (!items.length) return '';
        return items[Math.floor(rng() * items.length)];
      }
      case 'pick': {
        const items =
          rawArgs.length > 1
            ? rawArgs.map((a) => resolveText(a, depth + 1).trim()).filter(Boolean)
            : (rawArgs[0] ? resolveText(rawArgs[0], depth + 1).split(',').map((s) => s.trim()).filter(Boolean) : []);
        if (!items.length) return '';
        const pickRng = createSeededRng(seed ^ hashString(rawExpr));
        return items[Math.floor(pickRng() * items.length)];
      }

      // --- Environment / Character / Universal Card ---
      case 'user':
        return userName;
      case 'char':
        return charName;
      case 'group':
      case 'charifnotgroup':
        return groupList.join(', ');
      case 'groupnotmuted':
        return groupList.filter((m) => !mutedSet.has(m)).join(', ');
      case 'notchar':
        return [userName, ...groupList.filter((m) => m !== charName)].join(', ');
      case 'chardescription':
      case 'description':
        return resolveText(findCardSection(ctx.activeCard, 'description'), depth + 1);
      case 'charpersonality':
      case 'personality':
        return resolveText(findCardSection(ctx.activeCard, 'personality'), depth + 1);
      case 'charscenario':
      case 'scenario':
        return resolveText(findCardSection(ctx.activeCard, 'scenario'), depth + 1);
      case 'charprompt':
        return resolveText(findCardSection(ctx.activeCard, 'system_override'), depth + 1);
      case 'charinstruction':
        return resolveText(findCardSection(ctx.activeCard, 'post_history'), depth + 1);
      case 'chardepthprompt':
        return resolveText(findCardSection(ctx.activeCard, 'depth_note'), depth + 1);
      case 'charcreatornotes':
      case 'creatornotes':
        return findCardSection(ctx.activeCard, 'notes');
      case 'mesexamplesraw':
      case 'mesexamples':
        return resolveText(findCardSection(ctx.activeCard, 'examples'), depth + 1);
      case 'charfirstmessage':
      case 'greeting': {
        const idx = Number(rawArgs[0] ? arg(0) : 0) || 0;
        const greetings = (ctx.activeCard?.sections ?? []).filter((s) => s.prompt?.role === 'greeting');
        return resolveText(greetings[idx]?.content ?? greetings[0]?.content ?? '', depth + 1);
      }
      case 'charversion':
      case 'version':
      case 'char_version':
        return ctx.activeCard?.version ?? '';
      case 'persona':
        return ctx.persona ?? '';
      case 'model':
        return ctx.model ?? 'mock-tavern-rp';
      case 'original':
        return ctx.original ?? '';
      case 'systemprompt':
        return ctx.systemPrompt ?? '';
      case 'input':
        return ctx.input ?? '';
      case 'maxprompt':
      case 'maxprompttokens':
        return String(ctx.maxPrompt ?? Math.max(0, (ctx.maxContext ?? 4096) - (ctx.maxResponse ?? 512)));
      case 'maxcontext':
      case 'maxcontexttokens':
        return String(ctx.maxContext ?? 4096);
      case 'maxresponse':
      case 'maxresponsetokens':
        return String(ctx.maxResponse ?? 512);
      case 'ismobile':
        return ctx.isMobile ? 'true' : 'false';

      // --- Pointless Tavern Improvement: Universal Card Section Lookup ---
      case 'section': {
        const title = arg(0);
        return resolveText(findCardSection(ctx.activeCard, title), depth + 1);
      }
      case 'card': {
        const cardQuery = arg(0).toLowerCase();
        const sectionQuery = arg(1);
        const found = (ctx.workspaceCards ?? []).find(
          (c) => c.name.toLowerCase() === cardQuery || c.id.toLowerCase() === cardQuery,
        );
        if (!found) {
          warnings.push(`Card not found in workspace: "${cardQuery}"`);
          return '';
        }
        return resolveText(findCardSection(found, sectionQuery || 'description'), depth + 1);
      }

      // --- Chat macros ---
      case 'lastmessage':
        return activeMsgs.length ? activeMsgs[activeMsgs.length - 1].content : '';
      case 'lastmessageid':
        return activeMsgs.length ? String(activeMsgs.length - 1) : '';
      case 'lastusermessage': {
        for (let i = activeMsgs.length - 1; i >= 0; i--) {
          if (activeMsgs[i].role === 'user') return activeMsgs[i].content;
        }
        return '';
      }
      case 'lastcharmessage': {
        for (let i = activeMsgs.length - 1; i >= 0; i--) {
          if (activeMsgs[i].role === 'assistant') return activeMsgs[i].content;
        }
        return '';
      }
      case 'firstincludedmessageid':
        return String(ctx.firstIncludedMessageId ?? 0);
      case 'firstdisplayedmessageid':
        return String(ctx.firstDisplayedMessageId ?? 0);
      case 'currentswipeid': {
        const last = activeMsgs[activeMsgs.length - 1];
        return last ? String(last.active_swipe_index) : '0';
      }
      case 'lastswipeid': {
        const last = activeMsgs[activeMsgs.length - 1];
        return last ? String(Math.max(0, last.swipes.length - 1)) : '0';
      }
      case 'allchatrange':
        return activeMsgs.length ? `0-${activeMsgs.length - 1}` : '';

      // --- Time macros ---
      case 'time':
        return formatDateTime(now, 'time');
      case 'date':
        return formatDateTime(now, 'date');
      case 'weekday':
        return formatDateTime(now, 'weekday');
      case 'isotime':
        return formatDateTime(now, 'isotime');
      case 'isodate':
        return formatDateTime(now, 'isodate');
      case 'datetimeformat':
        return formatDateTime(now, 'custom', arg(0));
      case 'idleduration':
      case 'idle_duration':
        return ctx.lastMessageAt ? formatDuration(now.getTime() - ctx.lastMessageAt.getTime()) : '0s';
      case 'timediff': {
        const a = Date.parse(arg(0));
        const b = Date.parse(arg(1));
        if (Number.isNaN(a) || Number.isNaN(b)) {
          warnings.push(`Invalid date in timeDiff`);
          return '';
        }
        return formatDuration(Math.abs(a - b));
      }

      // --- State macros ---
      case 'lastgenerationtype':
        return ctx.lastGenerationType ?? 'normal';
      case 'hasextension':
        return (ctx.extensions ?? []).includes(arg(0)) ? 'true' : 'false';

      // --- Local Variables ---
      case 'setvar': {
        const k = arg(0).trim();
        const v = arg(1);
        localVars[k] = flags.includes('#') ? v : v.trim();
        return '';
      }
      case 'getvar':
        return localVars[arg(0).trim()] ?? '';
      case 'addvar': {
        const k = arg(0).trim();
        const next = addValues(localVars[k], arg(1));
        localVars[k] = next;
        return next;
      }
      case 'incvar': {
        const k = arg(0).trim();
        const next = String((Number(localVars[k]) || 0) + 1);
        localVars[k] = next;
        return next;
      }
      case 'decvar': {
        const k = arg(0).trim();
        const next = String((Number(localVars[k]) || 0) - 1);
        localVars[k] = next;
        return next;
      }
      case 'hasvar':
      case 'varexists':
        return Object.prototype.hasOwnProperty.call(localVars, arg(0).trim()) ? 'true' : 'false';
      case 'deletevar':
      case 'flushvar':
        delete localVars[arg(0).trim()];
        return '';
      case 'setvarkey':
      case 'setvarindex':
        setVarKey(localVars, arg(0).trim(), arg(1).trim(), arg(2));
        return '';
      case 'getvarkey':
      case 'getvarindex':
        return getVarKey(localVars, arg(0).trim(), arg(1).trim());

      // --- Global Variables ---
      case 'setglobalvar': {
        const k = arg(0).trim();
        const v = arg(1);
        globalVars[k] = flags.includes('#') ? v : v.trim();
        return '';
      }
      case 'getglobalvar':
        return globalVars[arg(0).trim()] ?? '';
      case 'addglobalvar': {
        const k = arg(0).trim();
        const next = addValues(globalVars[k], arg(1));
        globalVars[k] = next;
        return next;
      }
      case 'incglobalvar': {
        const k = arg(0).trim();
        const next = String((Number(globalVars[k]) || 0) + 1);
        globalVars[k] = next;
        return next;
      }
      case 'decglobalvar': {
        const k = arg(0).trim();
        const next = String((Number(globalVars[k]) || 0) - 1);
        globalVars[k] = next;
        return next;
      }
      case 'hasglobalvar':
      case 'globalvarexists':
        return Object.prototype.hasOwnProperty.call(globalVars, arg(0).trim()) ? 'true' : 'false';
      case 'deleteglobalvar':
      case 'flushglobalvar':
        delete globalVars[arg(0).trim()];
        return '';
      case 'setglobalvarkey':
      case 'setglobalvarindex':
        setVarKey(globalVars, arg(0).trim(), arg(1).trim(), arg(2));
        return '';
      case 'getglobalvarkey':
      case 'getglobalvarindex':
        return getVarKey(globalVars, arg(0).trim(), arg(1).trim());

      default:
        warnings.push(`Unknown macro: {{${nameRaw}}}`);
        return rawExpr;
    }
  };

  const evaluateCondition = (rawCond: string, depth: number): boolean => {
    let cond = rawCond.trim();
    let inverted = false;
    if (cond.startsWith('!')) {
      inverted = true;
      cond = cond.slice(1).trim();
    }
    let resolved: string;
    if (cond.startsWith('.') || cond.startsWith('$')) {
      const sh = evalVarShorthand(cond, depth + 1);
      resolved = sh.matched ? sh.value : resolveText(cond, depth + 1);
    } else if (/^[a-zA-Z][\w-]*$/.test(cond) && !cond.includes('{')) {
      const lower = cond.toLowerCase();
      const zeroArgMacros = new Set([
        'user', 'char', 'group', 'charifnotgroup', 'groupnotmuted', 'notchar',
        'chardescription', 'description', 'charpersonality', 'personality',
        'charscenario', 'scenario', 'charprompt', 'charinstruction',
        'chardepthprompt', 'charcreatornotes', 'creatornotes', 'mesexamplesraw',
        'mesexamples', 'charfirstmessage', 'greeting', 'charversion', 'version',
        'char_version', 'persona', 'model', 'original', 'systemprompt', 'input',
        'lastmessage', 'lastmessageid', 'lastusermessage', 'lastcharmessage',
        'ismobile', 'lastgenerationtype',
      ]);
      if (zeroArgMacros.has(lower)) {
        resolved = resolveSingle(cond, [], cond, [], depth + 1);
      } else {
        resolved = cond;
      }
    } else {
      resolved = resolveText(cond, depth + 1);
    }
    const falsy = isFalseBoolean(resolved);
    return inverted ? falsy : !falsy;
  };

  const resolveText = (input: string, depth: number): string => {
    if (!input || !input.includes('{{')) return input;
    if (depth > maxDepth) {
      warnings.push(`Max macro recursion depth (${maxDepth}) exceeded`);
      return input;
    }
    let out = '';
    let i = 0;
    while (i < input.length) {
      const open = input.indexOf('{{', i);
      if (open === -1) {
        out += input.slice(i);
        break;
      }
      out += input.slice(i, open);
      const close = findMacroClose(input, open);
      if (close === -1) {
        out += input.slice(open);
        break;
      }
      const rawExpr = input.slice(open, close + 2);
      const rawInner = input.slice(open + 2, close);
      if (steps >= maxSteps) {
        warnings.push(`Max macro step count (${maxSteps}) reached`);
        out += rawExpr;
        i = close + 2;
        continue;
      }
      steps++;

      const { flags, body } = parseFlags(rawInner);
      // Extract filter pipes when `>` flag is set
      let coreBody = body;
      let filters: string[] = [];
      if (flags.includes('>')) {
        const pipeParts = splitTopLevel(body, '|');
        coreBody = pipeParts[0].trim();
        filters = pipeParts.slice(1);
      }

      // Variable shorthand (.var / $var)
      if (coreBody.startsWith('.') || coreBody.startsWith('$')) {
        const res = evalVarShorthand(coreBody, depth);
        if (res.matched) {
          const filtered = filters.length ? applyFilters(res.value, filters, warnings) : res.value;
          trace.push({ step: steps, raw: rawExpr, name: res.name, resolved: filtered, depth, flags });
          out += filtered;
          i = close + 2;
          continue;
        }
      }

      // Split name & args (`::` syntax or legacy single `:` / space syntax)
      let name = '';
      let args: string[] = [];
      if (coreBody.startsWith('//')) {
        name = '//';
        args = [coreBody.slice(2)];
      } else if (coreBody.includes('::')) {
        const parts = splitTopLevel(coreBody, '::');
        name = parts[0].trim();
        args = parts.slice(1);
      } else {
        const sp = coreBody.match(/^([a-zA-Z][\w-]*)(?::\s*|\s+)([\s\S]*)$/);
        if (sp) {
          name = sp[1];
          args = [sp[2]];
        } else {
          name = coreBody.trim();
          args = [];
        }
      }

      const nameLower = name.toLowerCase();

      // Closing block seen stray
      if (flags.includes('/')) {
        warnings.push(`Unexpected closing block: ${rawExpr}`);
        i = close + 2;
        continue;
      }

      // Scoped multiline comment {{//}} ... {{///}}
      if (nameLower === '//' && coreBody.trim() === '//') {
        const endBlock = findClosingBlock(input, close + 2, '//');
        if (endBlock) {
          trace.push({ step: steps, raw: '{{//}}...{{///}}', name: '//', resolved: '', depth, flags });
          i = endBlock.end;
          continue;
        }
      }

      // Scoped {{if cond}}then{{else}}other{{/if}}
      if (nameLower === 'if' && args.length === 1) {
        const endBlock = findClosingBlock(input, close + 2, 'if');
        if (endBlock) {
          const blockBody = input.slice(close + 2, endBlock.start);
          const { thenBranch, elseBranch } = splitOnTopLevelElse(blockBody);
          const truthy = evaluateCondition(args[0], depth);
          const chosen = truthy ? thenBranch : elseBranch ?? '';
          let val = resolveText(chosen, depth + 1);
          if (!flags.includes('#')) val = val.trim();
          if (filters.length) val = applyFilters(val, filters, warnings);
          trace.push({ step: steps, raw: rawExpr, name: 'if', resolved: val, depth, flags });
          out += val;
          i = endBlock.end;
          continue;
        }
      }
      // Inline {{if cond::content}}
      if (nameLower === 'if' && args.length >= 2) {
        const truthy = evaluateCondition(args[0], depth);
        let val = truthy ? resolveText(args[1], depth + 1) : args[2] !== undefined ? resolveText(args[2], depth + 1) : '';
        if (!flags.includes('#')) val = val.trim();
        if (filters.length) val = applyFilters(val, filters, warnings);
        trace.push({ step: steps, raw: rawExpr, name: 'if', resolved: val, depth, flags });
        out += val;
        i = close + 2;
        continue;
      }

      // Scoped {{setvar::name}}value{{/setvar}} and {{setglobalvar::name}}value{{/setglobalvar}}
      if ((nameLower === 'setvar' || nameLower === 'setglobalvar') && args.length === 1) {
        const endBlock = findClosingBlock(input, close + 2, nameLower);
        if (endBlock) {
          const rawVal = input.slice(close + 2, endBlock.start);
          const resolvedVal = resolveText(rawVal, depth + 1);
          const k = resolveText(args[0], depth + 1).trim();
          const finalVal = flags.includes('#') ? resolvedVal : resolvedVal.trim();
          if (nameLower === 'setglobalvar') globalVars[k] = finalVal;
          else localVars[k] = finalVal;
          trace.push({ step: steps, raw: `${rawExpr}...{{/${nameLower}}}`, name: nameLower, resolved: '', depth, flags });
          i = endBlock.end;
          continue;
        }
      }

      // Scoped {{trim}}...{{/trim}}
      if (nameLower === 'trim' && args.length === 0) {
        const endBlock = findClosingBlock(input, close + 2, 'trim');
        if (endBlock) {
          const rawVal = input.slice(close + 2, endBlock.start);
          let val = resolveText(rawVal, depth + 1).trim();
          if (filters.length) val = applyFilters(val, filters, warnings);
          trace.push({ step: steps, raw: '{{trim}}...{{/trim}}', name: 'trim', resolved: val, depth, flags });
          out += val;
          i = endBlock.end;
          continue;
        }
      }

      const warnStart = warnings.length;
      let val = resolveSingle(name, args, rawExpr, flags, depth);
      if (filters.length && val !== rawExpr) {
        val = applyFilters(val, filters, warnings);
      }
      const warning = warnings.length > warnStart ? warnings[warnings.length - 1] : undefined;
      trace.push({ step: steps, raw: rawExpr, name, resolved: val, depth, flags, warning });
      out += val;
      i = close + 2;
    }
    return out;
  };

  let output = resolveText(text, 0);
  // Post-process non-scoped {{trim}} markers (strip surrounding newlines/whitespace)
  if (output.includes(TRIM_SENTINEL)) {
    output = output.replace(new RegExp(`\\s*${TRIM_SENTINEL}\\s*`, 'g'), '');
  }

  return { output, trace, warnings, local_vars: localVars, global_vars: globalVars, seed };
}
