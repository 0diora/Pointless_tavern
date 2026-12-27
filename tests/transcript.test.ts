import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { TranscriptStore } from '../server/transcript.ts';

const tmpFiles: string[] = [];
function makeStore(): TranscriptStore {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-tr-'));
  const file = path.join(dir, 'chat.jsonl');
  tmpFiles.push(dir);
  return new TranscriptStore(file, 'chat');
}

afterEach(() => {
  while (tmpFiles.length) fs.rmSync(tmpFiles.pop()!, { recursive: true, force: true });
});

describe('Event-sourced JSONL transcript', () => {
  it('preserves full revision history on edit and allows non-destructive undo/selection', () => {
    const s = makeStore();
    s.addMessage('main', 'user', 'Rowan', 'Draft 1');
    const st1 = s.getState('main');
    const msgId = st1.messages[0].id;

    s.reviseMessage('main', msgId, 'Draft 2', 'polish');
    s.reviseMessage('main', msgId, 'Draft 3', 'final');

    const st2 = s.getState('main');
    expect(st2.messages[0].content).toBe('Draft 3');
    expect(st2.messages[0].revisions).toHaveLength(3);
    expect(st2.messages[0].active_rev_index).toBe(2);

    // Undo non-destructively back to Draft 1
    s.selectRevision('main', msgId, 0);
    const st3 = s.getState('main');
    expect(st3.messages[0].content).toBe('Draft 1');
    expect(st3.messages[0].revisions).toHaveLength(3);
    expect(st3.all_events_count).toBe(4);
  });

  it('branches cleanly from any historical message without affecting main branch', () => {
    const s = makeStore();
    s.addMessage('main', 'assistant', 'Mara', 'Opening');
    s.addMessage('main', 'user', 'Rowan', 'Turn A');
    s.addMessage('main', 'assistant', 'Mara', 'Reply A');

    const mainBefore = s.getState('main');
    const forkId = mainBefore.messages[1].id;
    const brEv = s.createBranch('alt-path', 'main', forkId);
    s.addMessage(brEv.branch_id, 'assistant', 'Mara', 'Reply B (alternate)');

    const mainAfter = s.getState('main');
    const altAfter = s.getState(brEv.branch_id);

    expect(mainAfter.messages.map((m) => m.content)).toEqual(['Opening', 'Turn A', 'Reply A']);
    expect(altAfter.messages.map((m) => m.content)).toEqual(['Opening', 'Turn A', 'Reply B (alternate)']);
    expect(altAfter.branches).toHaveLength(2);
  });

  it('isolates revisions on inherited messages so editing a fork never mutates main', () => {
    const s = makeStore();
    s.addMessage('main', 'assistant', 'Mara', 'Original opening');
    const origId = s.getState('main').messages[0].id;
    const brEv = s.createBranch('alt', 'main', origId);

    s.reviseMessage(brEv.branch_id, origId, 'Forked opening', 'alt edit');
    expect(s.getState('main').messages[0].content).toBe('Original opening');
    expect(s.getState(brEv.branch_id).messages[0].content).toBe('Forked opening');

    s.selectRevision(brEv.branch_id, origId, 0);
    expect(s.getState(brEv.branch_id).messages[0].content).toBe('Original opening');
    expect(s.getState(brEv.branch_id).messages[0].swipes[0]).toBe('Original opening');
  });
});
