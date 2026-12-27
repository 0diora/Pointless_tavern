import fs from 'node:fs';
import path from 'node:path';
import type {
  MessageRole,
  TranscriptBranch,
  TranscriptEvent,
  TranscriptMessage,
  TranscriptState,
} from '../src/types/domain.ts';

/**
 * Append-only event-sourced JSONL transcript engine.
 * Every edit creates a revision; nothing silently overwrites history.
 */

export function parseEvents(jsonl: string): TranscriptEvent[] {
  const events: TranscriptEvent[] = [];
  const lines = jsonl.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    try {
      events.push(JSON.parse(line) as TranscriptEvent);
    } catch (err) {
      throw new Error(`Corrupt JSONL event at line ${i + 1}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return events;
}

export function serializeEvent(ev: TranscriptEvent): string {
  return JSON.stringify(ev) + '\n';
}

function uid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

/** Reconstruct materialized transcript state for a given branch from append-only events. */
export function replayTranscript(
  chatId: string,
  events: TranscriptEvent[],
  requestedBranchId = 'main',
): TranscriptState {
  const branchMap = new Map<string, TranscriptBranch>();
  const msgMap = new Map<string, TranscriptMessage>();
  const summaryByBranch = new Map<string, string>();
  const varsByBranch = new Map<string, Record<string, string>>();

  branchMap.set('main', {
    id: 'main',
    name: 'main',
    from_branch_id: null,
    fork_message_id: null,
    created_at: events[0]?.ts ?? new Date().toISOString(),
  });

  const sorted = [...events].sort((a, b) => a.seq - b.seq);

  // First pass: register all branches so we can compute the active branch lineage
  // before applying revisions/deletes (prevents edits on branch B from mutating branch A).
  for (const ev of sorted) {
    if (ev.type === 'branch_created') {
      branchMap.set(ev.branch_id, {
        id: ev.branch_id,
        name: ev.name,
        from_branch_id: ev.from_branch_id || null,
        fork_message_id: ev.fork_message_id,
        created_at: ev.ts,
      });
    }
  }

  const activeBranchId = branchMap.has(requestedBranchId) ? requestedBranchId : 'main';

  const chain: string[] = [];
  let cursor: string | null = activeBranchId;
  const seenChain = new Set<string>();
  while (cursor && !seenChain.has(cursor)) {
    seenChain.add(cursor);
    chain.unshift(cursor);
    cursor = branchMap.get(cursor)?.from_branch_id ?? null;
  }
  const lineageSet = new Set(chain);

  const shouldApplyMutation = (evBranchId: string, msgBranchId: string): boolean => {
    // Always apply mutations made on the active branch, or on the owning ancestor branch
    return evBranchId === activeBranchId || (evBranchId === msgBranchId && lineageSet.has(evBranchId));
  };

  for (const ev of sorted) {
    switch (ev.type) {
      case 'branch_created':
        break;
      case 'message_added': {
        const msg: TranscriptMessage = {
          id: ev.message_id,
          branch_id: ev.branch_id,
          parent_id: ev.parent_id,
          role: ev.role,
          speaker: ev.speaker,
          content: ev.content,
          revisions: [
            {
              rev_id: `${ev.message_id}_r0`,
              content: ev.content,
              speaker: ev.speaker,
              edited_at: ev.ts,
              reason: 'initial',
            },
          ],
          active_rev_index: 0,
          swipes: [ev.content],
          active_swipe_index: 0,
          deleted: false,
          created_at: ev.ts,
          untrusted: ev.untrusted ?? true,
        };
        msgMap.set(ev.message_id, msg);
        break;
      }
      case 'message_revised': {
        const msg = msgMap.get(ev.message_id);
        if (msg && shouldApplyMutation(ev.branch_id, msg.branch_id)) {
          msg.revisions.push({
            rev_id: ev.rev_id,
            content: ev.content,
            speaker: ev.speaker ?? msg.speaker,
            edited_at: ev.ts,
            reason: ev.reason,
          });
          msg.active_rev_index = msg.revisions.length - 1;
          msg.content = ev.content;
          if (ev.speaker) msg.speaker = ev.speaker;
          msg.swipes[msg.active_swipe_index] = ev.content;
        }
        break;
      }
      case 'revision_selected': {
        const msg = msgMap.get(ev.message_id);
        if (
          msg &&
          shouldApplyMutation(ev.branch_id, msg.branch_id) &&
          ev.rev_index >= 0 &&
          ev.rev_index < msg.revisions.length
        ) {
          msg.active_rev_index = ev.rev_index;
          msg.content = msg.revisions[ev.rev_index].content;
          if (msg.revisions[ev.rev_index].speaker) {
            msg.speaker = msg.revisions[ev.rev_index].speaker!;
          }
          msg.swipes[msg.active_swipe_index] = msg.content;
        }
        break;
      }
      case 'swipe_added': {
        const msg = msgMap.get(ev.message_id);
        if (msg && shouldApplyMutation(ev.branch_id, msg.branch_id)) {
          msg.swipes.push(ev.content);
          msg.active_swipe_index = msg.swipes.length - 1;
          msg.revisions.push({
            rev_id: uid('swipe'),
            content: ev.content,
            speaker: msg.speaker,
            edited_at: ev.ts,
            reason: `swipe #${msg.swipes.length}`,
          });
          msg.active_rev_index = msg.revisions.length - 1;
          msg.content = ev.content;
        }
        break;
      }
      case 'message_deleted': {
        const msg = msgMap.get(ev.message_id);
        if (msg && shouldApplyMutation(ev.branch_id, msg.branch_id)) msg.deleted = ev.deleted;
        break;
      }
      case 'summary_updated': {
        summaryByBranch.set(ev.branch_id, ev.summary);
        break;
      }
      case 'var_updated': {
        if (ev.scope === 'local') {
          const store = { ...(varsByBranch.get(ev.branch_id) ?? {}) };
          if (ev.value === null) delete store[ev.key];
          else store[ev.key] = ev.value;
          varsByBranch.set(ev.branch_id, store);
        }
        break;
      }
    }
  }

  // Walk ancestor lineage to collect inherited prefix messages up to each fork point (cycle-safe)
  const collectBranchMessages = (
    branchId: string,
    maxMsgId?: string | null,
    visited = new Set<string>(),
  ): TranscriptMessage[] => {
    if (visited.has(branchId)) return [];
    visited.add(branchId);
    const branch = branchMap.get(branchId);
    let prefix: TranscriptMessage[] = [];
    if (branch?.from_branch_id && branch.from_branch_id !== branchId && branchMap.has(branch.from_branch_id)) {
      prefix = branch.fork_message_id
        ? collectBranchMessages(branch.from_branch_id, branch.fork_message_id, visited)
        : [];
    }
    const own = [...msgMap.values()].filter((m) => m.branch_id === branchId);
    const combined = [...prefix, ...own];
    if (maxMsgId) {
      const idx = combined.findIndex((m) => m.id === maxMsgId);
      if (idx >= 0) return combined.slice(0, idx + 1);
    }
    return combined;
  };

  // Collect inherited vars & summary along branch ancestry
  const mergedVars: Record<string, string> = {};
  let summary = '';
  for (const b of chain) {
    Object.assign(mergedVars, varsByBranch.get(b) ?? {});
    if (summaryByBranch.has(b)) summary = summaryByBranch.get(b)!;
  }

  return {
    chat_id: chatId,
    active_branch_id: activeBranchId,
    branches: [...branchMap.values()],
    messages: collectBranchMessages(activeBranchId),
    all_events_count: events.length,
    rolling_summary: summary,
    local_vars: mergedVars,
  };
}

type TranscriptEventInput = TranscriptEvent extends infer T
  ? T extends TranscriptEvent
    ? Omit<T, 'event_id' | 'seq' | 'ts'>
    : never
  : never;

export class TranscriptStore {
  constructor(private filePath: string, public chatId: string) {}

  readEvents(): TranscriptEvent[] {
    if (!fs.existsSync(this.filePath)) return [];
    return parseEvents(fs.readFileSync(this.filePath, 'utf8'));
  }

  append(partial: TranscriptEventInput): TranscriptEvent {
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const existing = this.readEvents();
    const seq = existing.length ? existing[existing.length - 1].seq + 1 : 0;
    const ev = {
      ...partial,
      event_id: uid('ev'),
      seq,
      ts: new Date().toISOString(),
    } as TranscriptEvent;
    fs.appendFileSync(this.filePath, serializeEvent(ev), 'utf8');
    return ev;
  }

  getState(branchId = 'main'): TranscriptState {
    return replayTranscript(this.chatId, this.readEvents(), branchId);
  }

  addMessage(branchId: string, role: MessageRole, speaker: string, content: string, parentId?: string | null): TranscriptEvent {
    const state = this.getState(branchId);
    const prev = state.messages.length ? state.messages[state.messages.length - 1].id : null;
    return this.append({
      type: 'message_added',
      branch_id: branchId,
      message_id: uid('msg'),
      parent_id: parentId !== undefined ? parentId : prev,
      role,
      speaker,
      content,
      untrusted: true,
    });
  }

  reviseMessage(branchId: string, messageId: string, content: string, reason?: string, speaker?: string): TranscriptEvent {
    return this.append({
      type: 'message_revised',
      branch_id: branchId,
      message_id: messageId,
      rev_id: uid('rev'),
      content,
      speaker,
      reason,
    });
  }

  selectRevision(branchId: string, messageId: string, revIndex: number): TranscriptEvent {
    return this.append({
      type: 'revision_selected',
      branch_id: branchId,
      message_id: messageId,
      rev_index: revIndex,
    });
  }

  addSwipe(branchId: string, messageId: string, content: string): TranscriptEvent {
    return this.append({
      type: 'swipe_added',
      branch_id: branchId,
      message_id: messageId,
      content,
    });
  }

  setDeleted(branchId: string, messageId: string, deleted: boolean): TranscriptEvent {
    return this.append({
      type: 'message_deleted',
      branch_id: branchId,
      message_id: messageId,
      deleted,
    });
  }

  createBranch(name: string, fromBranchId: string, forkMessageId: string | null): TranscriptEvent {
    const safeId =
      name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || uid('br');
    const existing = this.getState(fromBranchId).branches;
    const branchId = existing.some((b) => b.id === safeId) ? `${safeId}-${Date.now().toString(36).slice(-4)}` : safeId;
    return this.append({
      type: 'branch_created',
      branch_id: branchId,
      name,
      from_branch_id: fromBranchId,
      fork_message_id: forkMessageId,
    });
  }
}
