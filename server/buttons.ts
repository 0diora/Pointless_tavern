import path from 'node:path';
import { TOOL_NAME_PATTERN } from './tool-registry.ts';
import type { WorkflowButton, ButtonFileGrant, ReadGrant, ButtonRole, ButtonSkill } from '../src/types/domain.ts';

/**
 * Workflow buttons — the user's own pipeline of AI actions.
 *
 * Each button owns: a system prompt, a per-button grant tree (r off/soft/hard, w on/off
 * per file), skills, an outside-workspace switch with a path list, an internet switch,
 * and a roleplay-output switch. Nothing here reads the project tree's state: every grant
 * belongs to one button.
 */

export const DEFAULT_BUTTON_BUDGET = 12_000;
/** Per-button skills are defined by the user later. Until then a button has none. */
export const BUTTON_SKILLS: ButtonSkill[] = [];

const READ_GRANTS: ReadGrant[] = ['off', 'soft', 'hard'];
const ROLES: ButtonRole[] = ['user', 'system', 'assistant'];

/** Next value of the r switch: off → soft (green) → hard (red) → off. */
export function cycleReadGrant(value: ReadGrant): ReadGrant {
  return value === 'off' ? 'soft' : value === 'soft' ? 'hard' : 'off';
}

export function slugifyButtonId(label: string): string {
  return (
    label
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'button'
  );
}

function normalizeGrant(raw: unknown): ButtonFileGrant {
  const obj = (raw ?? {}) as Partial<ButtonFileGrant>;
  return {
    r: READ_GRANTS.includes(obj.r as ReadGrant) ? (obj.r as ReadGrant) : 'off',
    w: obj.w === true,
  };
}

/** Coerce anything read from disk or from the UI into a valid button. */
export function normalizeButton(raw: Partial<WorkflowButton>, fallbackId?: string): WorkflowButton {
  const label = String(raw.label ?? 'Untitled button').trim() || 'Untitled button';
  const files: Record<string, ButtonFileGrant> = {};
  for (const [rel, grant] of Object.entries(raw.files ?? {})) {
    const clean = rel.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!clean || clean.split('/').includes('..')) continue;
    const g = normalizeGrant(grant);
    // Off on both axes = not in the tree at all.
    if (g.r !== 'off' || g.w) files[clean] = g;
  }
  return {
    id: slugifyButtonId(raw.id ?? fallbackId ?? label),
    label,
    system_prompt: String(raw.system_prompt ?? ''),
    role: ROLES.includes(raw.role as ButtonRole) ? (raw.role as ButtonRole) : 'user',
    files,
    skills: (raw.skills ?? []).filter((s) => BUTTON_SKILLS.some((k) => k.id === s)),
    allow_outside: raw.allow_outside === true,
    outside_paths: (raw.outside_paths ?? []).map((p) => String(p).trim()).filter(Boolean),
    allow_internet: raw.allow_internet === true,
    roleplay_output: raw.roleplay_output === true,
    tools: [...new Set((raw.tools ?? []).map((t) => String(t)).filter((t) => TOOL_NAME_PATTERN.test(t)))],
    budget_tokens: clampBudget(raw.budget_tokens),
    updated_at: new Date().toISOString(),
  };
}

export const MIN_BUTTON_BUDGET = 512;
export const MAX_BUTTON_BUDGET = 200_000;

export function clampBudget(value: unknown): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : DEFAULT_BUTTON_BUDGET;
  return Math.max(MIN_BUTTON_BUDGET, Math.min(MAX_BUTTON_BUDGET, n));
}

export function estimateTokens(text: string): number {
  return text ? Math.ceil(text.length / 4) + 3 : 0;
}

export interface ContextFile {
  path: string;
  content: string;
  grant: ButtonFileGrant;
  tokens: number;
  origin: 'workspace' | 'outside';
}

export interface ContextPlan {
  hard: ContextFile[];
  soft: ContextFile[];
  dropped: string[];
  tokens: number;
  budget: number;
}

/**
 * Decide what enters the run. Hard files must fit completely or the run is refused.
 * Soft files fill the remaining budget in path order; the rest are reported as dropped.
 */
export function planContext(files: ContextFile[], budget: number): ContextPlan {
  const hard = files.filter((f) => f.grant.r === 'hard');
  const soft = files.filter((f) => f.grant.r === 'soft');
  const hardTokens = hard.reduce((sum, f) => sum + f.tokens, 0);
  if (hardTokens > budget) {
    throw new Error(
      `Context overfilled: hard-read (red r) files need ~${hardTokens} tokens, budget is ${budget}. ` +
        `Switch some red r to green, or remove files from this button.`,
    );
  }
  let used = hardTokens;
  const kept: ContextFile[] = [];
  const dropped: string[] = [];
  for (const f of soft.sort((a, b) => a.path.localeCompare(b.path))) {
    if (used + f.tokens <= budget) {
      kept.push(f);
      used += f.tokens;
    } else {
      dropped.push(f.path);
    }
  }
  return { hard, soft: kept, dropped, tokens: used, budget };
}

/** Outside paths are only usable when the switch is on and the path sits inside a listed root. */
export function isUnderAllowedRoot(absPath: string, roots: string[]): boolean {
  const target = path.resolve(absPath);
  return roots.some((root) => {
    const base = path.resolve(root);
    return target === base || target.startsWith(base + path.sep);
  });
}

export interface ParsedWrites {
  writes: { path: string; content: string }[];
  cleaned: string;
}

/**
 * The model writes files by replying with one fenced JSON block:
 *   ```json
 *   {"writes":[{"path":"plan.txt","content":"..."}]}
 *   ```
 * Anything else in the reply is kept as the button's visible output.
 */
export function parseWrites(output: string): ParsedWrites {
  const fence = /```json\s*([\s\S]*?)```/g;
  const writes: { path: string; content: string }[] = [];
  let cleaned = output;
  let match: RegExpExecArray | null;
  while ((match = fence.exec(output))) {
    try {
      const parsed = JSON.parse(match[1]) as { writes?: unknown };
      if (!Array.isArray(parsed.writes)) continue;
      for (const w of parsed.writes) {
        const item = w as { path?: unknown; content?: unknown };
        if (typeof item.path === 'string' && typeof item.content === 'string') {
          writes.push({ path: item.path, content: item.content });
        }
      }
      cleaned = cleaned.replace(match[0], '').trim();
    } catch {
      // not a write block — leave it in the visible output
    }
  }
  return { writes, cleaned };
}
