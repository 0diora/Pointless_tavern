import type { ToolProposal } from '../src/types/domain.ts';

/**
 * LCS-based unified diff generator with context lines so single-line edits
 * stay readable instead of marking the rest of the file changed.
 */
export function makeUnifiedDiff(target: string, before: string | null, after: string | null, context = 3): string {
  const bLines = before === null ? [] : before.split(/\r?\n/);
  const aLines = after === null ? [] : after.split(/\r?\n/);
  const header = [
    `--- ${before === null ? '/dev/null' : `a/${target}`}`,
    `+++ ${after === null ? '/dev/null' : `b/${target}`}`,
  ];

  // Fallback for very large files to avoid O(N*M) memory blowup
  const m = bLines.length;
  const n = aLines.length;
  if (m * n > 250_000) {
    return [
      ...header,
      `@@ -${m ? 1 : 0},${m} +${n ? 1 : 0},${n} @@`,
      ...bLines.map((l) => `-${l}`),
      ...aLines.map((l) => `+${l}`),
    ].join('\n');
  }

  // Standard DP LCS table
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i][j] = bLines[i] === aLines[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  type Op = { kind: ' ' | '-' | '+'; text: string };
  const ops: Op[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (bLines[i] === aLines[j]) {
      ops.push({ kind: ' ', text: bLines[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ kind: '-', text: bLines[i] });
      i++;
    } else {
      ops.push({ kind: '+', text: aLines[j] });
      j++;
    }
  }
  while (i < m) ops.push({ kind: '-', text: bLines[i++] });
  while (j < n) ops.push({ kind: '+', text: aLines[j++] });

  const changedIdx: number[] = [];
  ops.forEach((op, idx) => {
    if (op.kind !== ' ') changedIdx.push(idx);
  });
  if (changedIdx.length === 0) {
    return [...header, '@@ -0,0 +0,0 @@', ' (no changes)'].join('\n');
  }

  // Group hunks with surrounding context
  const ranges: Array<[number, number]> = [];
  for (const idx of changedIdx) {
    const start = Math.max(0, idx - context);
    const end = Math.min(ops.length - 1, idx + context);
    const last = ranges[ranges.length - 1];
    if (last && start <= last[1] + 1) last[1] = Math.max(last[1], end);
    else ranges.push([start, end]);
  }

  const out: string[] = [...header];
  for (const [start, end] of ranges) {
    let oldLine = 1;
    let newLine = 1;
    for (let k = 0; k < start; k++) {
      if (ops[k].kind !== '+') oldLine++;
      if (ops[k].kind !== '-') newLine++;
    }
    const slice = ops.slice(start, end + 1);
    const oldCount = slice.filter((o) => o.kind !== '+').length;
    const newCount = slice.filter((o) => o.kind !== '-').length;
    out.push(`@@ -${oldCount ? oldLine : Math.max(0, oldLine - 1)},${oldCount} +${newCount ? newLine : Math.max(0, newLine - 1)},${newCount} @@`);
    for (const op of slice) out.push(`${op.kind}${op.text}`);
  }
  return out.join('\n');
}

export interface ToolDefinition {
  name: string;
  description: string;
  mutating: boolean;
  requires_shell_opt_in?: boolean;
  requires_web_opt_in?: boolean;
  parameters: Record<string, string>;
}

export const DOMAIN_TOOLS: ToolDefinition[] = [
  {
    name: 'create_card',
    description: 'Propose creating a new universal card inside the active workspace.',
    mutating: true,
    parameters: { category: 'string', name: 'string', tags: 'string[]', description: 'string', notes: 'string?' },
  },
  {
    name: 'update_card',
    description: 'Propose appending or replacing a section on an existing workspace card.',
    mutating: true,
    parameters: { category: 'string', card_id: 'string', section_title: 'string', content: 'string' },
  },
  {
    name: 'patch_message',
    description: 'Propose a non-destructive revision to an existing transcript message.',
    mutating: true,
    parameters: { message_id: 'string', new_content: 'string', reason: 'string' },
  },
  {
    name: 'branch_chat',
    description: 'Create a new transcript branch from a specific message id.',
    mutating: true,
    parameters: { name: 'string', fork_message_id: 'string?' },
  },
  {
    name: 'create_lore',
    description: 'Propose adding a lorebook entry to a workspace lorebook.',
    mutating: true,
    parameters: { lorebook_id: 'string', comment: 'string', keys: 'string[]', content: 'string' },
  },
  {
    name: 'read_file',
    description: 'Read a text file inside the active workspace (read-only, path-jailed).',
    mutating: false,
    parameters: { path: 'string' },
  },
  {
    name: 'write_file',
    description: 'Propose writing or updating a text file inside the active workspace (path-jailed).',
    mutating: true,
    parameters: { path: 'string', content: 'string' },
  },
  {
    name: 'fetch_url',
    description: 'Fetch a web page as text (requires Settings -> Allow Web Fetch opt-in).',
    mutating: false,
    requires_web_opt_in: true,
    parameters: { url: 'string' },
  },
  {
    name: 'run_shell',
    description: 'OPT-IN ONLY: Execute a shell command inside the workspace. Blocked unless explicitly enabled in Settings.',
    mutating: true,
    requires_shell_opt_in: true,
    parameters: { command: 'string' },
  },
];

/**
 * Untrusted-data guard: checks if a caller claims permission escalation from RP/lore text.
 * Tool permissions come strictly from AppSettings, never from prompt/card/transcript text.
 */
export function assertToolAllowed(
  toolName: string,
  settings: { allow_shell_tool: boolean; allow_web_fetch: boolean },
): { allowed: boolean; reason?: string } {
  const def = DOMAIN_TOOLS.find((t) => t.name === toolName);
  if (!def) return { allowed: false, reason: `Unknown tool: ${toolName}` };
  if (def.requires_shell_opt_in && !settings.allow_shell_tool) {
    return {
      allowed: false,
      reason: 'Blocked: raw shell tool is opt-in only. Enable "Allow Shell Tool" in Settings to permit it.',
    };
  }
  if (def.requires_web_opt_in && !settings.allow_web_fetch) {
    return {
      allowed: false,
      reason: 'Blocked: web fetch tool is opt-in only. Enable "Allow Web Fetch" in Settings to permit it.',
    };
  }
  return { allowed: true };
}

export function createProposal(
  params: Omit<ToolProposal, 'id' | 'status' | 'created_at' | 'diff'> & { diff?: string },
): ToolProposal {
  return {
    id: `prop_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    tool_name: params.tool_name,
    summary: params.summary,
    target_path: params.target_path,
    args: params.args,
    before_content: params.before_content,
    after_content: params.after_content,
    diff: params.diff ?? makeUnifiedDiff(params.target_path ?? params.tool_name, params.before_content, params.after_content),
    status: 'pending',
    requires_shell_opt_in: params.requires_shell_opt_in,
    source_agent: params.source_agent,
    subagent_id: params.subagent_id,
    created_at: new Date().toISOString(),
  };
}
