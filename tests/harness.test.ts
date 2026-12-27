import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { TavernBackend } from '../server/backend.ts';
import {
  buildHarnessContext,
  canRead,
  canWrite,
  cyclePermission,
  DEFAULT_HARNESS_BUDGET,
  HarnessStore,
  harnessRelPath,
  rankHarnessCandidates,
} from '../server/harness.ts';

const tmpDirs: string[] = [];

function makeBackend(): TavernBackend {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-harness-'));
  tmpDirs.push(dir);
  fs.cpSync(path.resolve(process.cwd(), 'user/data'), dir, { recursive: true });
  // chat_history.json is runtime state; a copied sample vault must start without one.
  for (const ws of fs.readdirSync(path.join(dir, 'workspaces'))) {
    const chatsDir = path.join(dir, 'workspaces', ws, 'chats');
    if (!fs.existsSync(chatsDir)) continue;
    for (const chat of fs.readdirSync(chatsDir)) {
      if (!fs.statSync(path.join(chatsDir, chat)).isDirectory()) continue;
      fs.rmSync(path.join(chatsDir, chat, 'chat_history.json'), { force: true });
    }
  }
  return new TavernBackend(dir);
}

function wsRootOf(b: TavernBackend): string {
  const snap = b.getSnapshot();
  return path.join(b.vaultRoot, 'workspaces', snap.active_workspace!.id);
}

afterEach(() => {
  while (tmpDirs.length) fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
});

describe('Harness r/w grant algebra', () => {
  it('treats r and w as independent axes with rw as the default', () => {
    expect(canRead('rw')).toBe(true);
    expect(canWrite('rw')).toBe(true);
    expect(canRead('r-')).toBe(true);
    expect(canWrite('r-')).toBe(false);
    expect(canRead('-w')).toBe(false);
    expect(canWrite('-w')).toBe(true);
    expect(canRead('--')).toBe(false);
    expect(canWrite('--')).toBe(false);

    // Flip one axis, leave the other alone.
    expect(cyclePermission('rw', 'r')).toBe('-w');
    expect(cyclePermission('rw', 'w')).toBe('r-');
    expect(cyclePermission('r-', 'w')).toBe('rw');
    expect(cyclePermission('--', 'r')).toBe('r-');
    expect(cyclePermission('-w', 'w')).toBe('--');
  });
});

describe('Harness chat_history.json lifecycle', () => {
  it('auto-creates one chat_history.json per chat and mirrors messages into it', () => {
    const b = makeBackend();
    const ws = wsRootOf(b);
    const harnessPath = path.join(ws, harnessRelPath('session-01'));
    fs.rmSync(harnessPath, { force: true }); // sample vault may ship one already
    expect(fs.existsSync(harnessPath)).toBe(false);

    // Merely asking for harness state creates the file.
    const state = b.getHarness();
    expect(fs.existsSync(harnessPath)).toBe(true);
    expect(state.file_path).toBe('chats/session-01/chat_history.json');
    expect(state.schema).toBe('pointless-tavern/harness@1');
    expect(state.budget_tokens).toBe(DEFAULT_HARNESS_BUDGET);
    expect(state.default_permission).toBe('rw');
    expect(state.stats.files_hidden).toBe(0);

    b.addMessage('user', 'Rowan', 'The fog swallowed the third trawler.');
    const doc = JSON.parse(fs.readFileSync(harnessPath, 'utf8'));
    expect(doc.messages.map((m: { content: string }) => m.content)).toContain('The fog swallowed the third trawler.');
    expect(doc.files['chats/session-01/chat_history.json'].permission).toBe('rw');

    // A new chat gets its own file, with its own (empty) history.
    const created = b.createChat('second-session');
    const otherPath = path.join(ws, harnessRelPath(created.chat_id));
    expect(fs.existsSync(otherPath)).toBe(true);
    const otherDoc = JSON.parse(fs.readFileSync(otherPath, 'utf8'));
    expect(otherDoc.chat_id).toBe(created.chat_id);
    expect(otherDoc.messages).toHaveLength(0);
  });

  it('keeps grants per chat, so two chats can disagree about the same file', () => {
    const b = makeBackend();
    b.setFilePermission('notes/scratchpad.md', '--');
    expect(b.getHarness().files.find((f) => f.path === 'notes/scratchpad.md')!.permission).toBe('--');

    const second = b.createChat('private-chat');
    const other = b.getHarness(second.chat_id);
    expect(other.files.find((f) => f.path === 'notes/scratchpad.md')!.permission).toBe('rw');
    expect(b.getHarness('session-01').files.find((f) => f.path === 'notes/scratchpad.md')!.permission).toBe('--');
  });
});

describe('Harness folder grants', () => {
  it('overwrites the grant on every file under a folder in one action', () => {
    const b = makeBackend();
    b.writeWorkspaceFile('notes/a.md', 'alpha');
    b.writeWorkspaceFile('notes/deep/b.md', 'beta');
    b.writeWorkspaceFile('lorebooks/x.json', '{}');
    b.setFolderPermission('notes', '-w');
    const perms = Object.fromEntries(b.getHarness().files.map((f) => [f.path, f.permission]));
    expect(perms['notes/a.md']).toBe('-w');
    expect(perms['notes/deep/b.md']).toBe('-w');
    expect(perms['lorebooks/x.json']).toBe('rw'); // untouched sibling folder
    expect(() => b.setFolderPermission('does-not-exist', 'rw')).toThrow(/no files/);
  });
});

describe('Harness as a workspace-wide policy', () => {
  it('propagates grants to every other chat while keeping each history file self-granted', () => {
    const b = makeBackend();
    b.createChat('other-chat');
    b.selectChat('session-01'); // createChat activates the new chat; go back to the source
    b.setFilePermission('notes/scratchpad.md', 'r-');
    b.saveHarnessSettings({ budget_tokens: 9000 });
    const res = b.propagateHarnessGrants('session-01');
    expect(res.applied_to).toContain('other-chat');

    const other = b.getHarness('other-chat');
    expect(other.files.find((f) => f.path === 'notes/scratchpad.md')!.permission).toBe('r-');
    expect(other.budget_tokens).toBe(9000);
    // The target keeps its OWN history file self-grant instead of the source's.
    const ownSelf = other.files.find((f) => f.path === 'chats/other-chat/chat_history.json')!;
    expect(ownSelf.rationale).toContain('inherited from session-01');
    const sourceSelfInOther = other.files.find((f) => f.path === 'chats/session-01/chat_history.json')!;
    expect(sourceSelfInOther.rationale).toBeUndefined();
  });
});

describe('Harness enforcement', () => {
  it('blocks model writes unless w is granted, while the human owner is never gated', () => {
    const b = makeBackend();
    b.setFilePermission('notes/scratchpad.md', 'r-');

    expect(() => b.writeWorkspaceFile('notes/scratchpad.md', 'agent edit', 'agent')).toThrow(/Harness denied/);
    expect(() => b.deleteWorkspaceFile('notes/scratchpad.md', 'agent')).toThrow(/Harness denied/);
    // User edits always win.
    expect(() => b.writeWorkspaceFile('notes/scratchpad.md', 'human edit', 'user')).not.toThrow();
    expect(b.readWorkspaceFile('notes/scratchpad.md')).toBe('human edit');

    b.setFilePermission('notes/scratchpad.md', 'rw');
    expect(() => b.writeWorkspaceFile('notes/scratchpad.md', 'agent edit', 'agent')).not.toThrow();
  });

  it('enforces write-only and no-access grants in both directions', () => {
    const b = makeBackend();
    b.setFilePermission('notes/scratchpad.md', '-w');
    expect(() => b.writeWorkspaceFile('notes/scratchpad.md', 'blind write', 'agent')).not.toThrow();
    expect(() => b.readWorkspaceFile('notes/scratchpad.md', 'agent')).toThrow(/Harness denied/);

    b.setFilePermission('notes/scratchpad.md', '--');
    expect(() => b.readWorkspaceFile('notes/scratchpad.md', 'agent')).toThrow(/Harness denied/);
    expect(() => b.writeWorkspaceFile('notes/scratchpad.md', 'nope', 'agent')).toThrow(/Harness denied/);
  });

  it('refuses agent self-escalation and agent pinning, and gates history compaction on the harness file itself', async () => {
    const b = makeBackend();
    const store = new HarnessStore(wsRootOf(b), 'session-01');
    store.ensure();
    store.setPermission('notes/scratchpad.md', 'r-');

    expect(() => store.cyclePermission('notes/scratchpad.md', 'w', 'agent')).toThrow(/may not widen/);
    // Demoting is always allowed, so the model can drop files out of context itself.
    expect(() => store.cyclePermission('notes/scratchpad.md', 'r', 'agent')).not.toThrow();
    store.setPermission('notes/scratchpad.md', 'r-');
    expect(() => store.addFile('notes/scratchpad.md', 'rw', 'agent', 'sneaky')).not.toThrow(); // keeps r- (no widening)
    expect(store.read().files['notes/scratchpad.md'].permission).toBe('r-');

    store.setPermission('notes/scratchpad.md', '--');
    expect(() => store.addFile('notes/scratchpad.md', 'r-', 'agent', 'sneaky')).toThrow(/not granted/);
    expect(() => store.addFile('notes/scratchpad.md', 'r-', 'agent', 'pin it', true)).toThrow();

    // The harness file's own w grant controls self-compaction.
    await b.autoSelectHarness('mara trawler');
    expect(b.getHarness().files.some((f) => f.auto_selected)).toBe(true);
    b.setFilePermission('chats/session-01/chat_history.json', 'r-');
    expect(() => b.compactHarness()).toThrow(/may not compact/);
    b.setFilePermission('chats/session-01/chat_history.json', 'rw');
    expect(b.compactHarness().files.some((f) => f.auto_selected)).toBe(false);
  });
});

describe('Harness context assembly', () => {
  it('injects only r-granted files, respects the budget, and never leaks no-access paths', () => {
    const b = makeBackend();
    fs.mkdirSync(path.join(wsRootOf(b), 'notes'), { recursive: true });
    b.writeWorkspaceFile('notes/lighthouse.md', 'The lighthouse keeper logs every trawler. '.repeat(40));
    b.writeWorkspaceFile('notes/secret.md', 'HIDDEN-DO-NOT-LEAK salt ledger');
    b.setFilePermission('notes/secret.md', '--');
    b.setFilePermission('notes/scratchpad.md', 'r-');
    b.pinHarnessFile('notes/lighthouse.md', true);
    b.saveHarnessSettings({ budget_tokens: 800 });

    const prompt = b.assembleCurrentPrompt('');
    const harnessMsg = prompt.messages.find((m) => m.id === 'harness_context')!;
    expect(harnessMsg).toBeTruthy();
    expect(harnessMsg.content).toContain('lighthouse keeper');
    expect(harnessMsg.content).not.toContain('HIDDEN-DO-NOT-LEAK');
    // Hidden files are named as off-limits, never inlined.
    expect(harnessMsg.content).toContain('No access');
    expect(harnessMsg.content).toContain('notes/secret.md');
    expect(prompt.harness_files).toContain('notes/lighthouse.md');
    expect(prompt.harness_files).not.toContain('notes/secret.md');
    expect(prompt.harness_truncated).toBe(true); // budget 800 cannot hold everything r-granted
    expect(prompt.harness_tokens).toBeGreaterThan(0);
  });

  it('orders pinned files first so they survive a tight budget', () => {
    const b = makeBackend();
    b.writeWorkspaceFile('notes/zz-pinned.md', 'PINNED-CANARY content '.repeat(20));
    b.saveHarnessSettings({ budget_tokens: 900 });
    b.pinHarnessFile('notes/zz-pinned.md', true);

    const build = buildHarnessContext(
      wsRootOf(b),
      new HarnessStore(wsRootOf(b), 'session-01').read(),
      ['notes/zz-pinned.md', 'notes/scratchpad.md'],
      {},
    );
    expect(build.markdown).toContain('PINNED-CANARY');
    expect(build.files[0]).toBe('notes/zz-pinned.md');
  });

  it('does not inline the harness file itself, only a digest', () => {
    const b = makeBackend();
    const build = buildHarnessContext(wsRootOf(b), new HarnessStore(wsRootOf(b), 'session-01').read(), [], {});
    expect(build.files).not.toContain('chats/session-01/chat_history.json');
    expect(build.markdown).toContain('harness self');
  });
});

describe('Harness auto-select skill', () => {
  it('ranks candidates lexically and records agent picks without changing grants', async () => {
    const b = makeBackend();
    b.writeWorkspaceFile('notes/lighthouse.md', 'The lighthouse beam sweeps East Breakwater every eleven seconds.');
    b.writeWorkspaceFile('notes/market.md', 'Fish prices, rope, tar. Nothing about the trawlers.');
    b.writeWorkspaceFile('notes/forbidden.md', 'lighthouse lighthouse lighthouse');
    b.setFilePermission('notes/forbidden.md', '--');

    const ranked = rankHarnessCandidates('describe the lighthouse beam', [
      { path: 'notes/lighthouse.md', content: 'beam sweeps' },
      { path: 'notes/market.md', content: 'fish prices' },
    ]);
    expect(ranked[0].path).toBe('notes/lighthouse.md');

    const res = await b.autoSelectHarness('describe the lighthouse beam');
    const paths = res.picked.map((p) => p.path);
    expect(paths).toContain('notes/lighthouse.md');
    expect(paths).not.toContain('notes/forbidden.md');
    expect(paths).not.toContain('notes/scratchpad.md');

    const harness = res.harness;
    const entry = harness.files.find((f) => f.path === 'notes/lighthouse.md')!;
    expect(entry.auto_selected).toBe(true);
    expect(entry.added_by).toBe('agent');
    expect(entry.permission).toBe('rw'); // unchanged: the model never grants itself anything
    expect(harness.stats.included).toBeGreaterThan(0);
  });

  it('deprioritises structural files that only match incidentally', () => {
    const ranked = rankHarnessCandidates('trawler tide compass', [
      { path: 'workspace.json', content: 'trawler tide compass trawler tide compass' },
      { path: 'notes/harbor.md', content: 'trawler tide compass' },
    ]);
    expect(ranked[0].path).toBe('notes/harbor.md');
  });

  it('runs a full mock turn that auto-picks first and materializes the harness', async () => {
    const b = makeBackend();
    b.saveHarnessSettings({ auto_select: true });
    b.writeWorkspaceFile('notes/lighthouse.md', 'The lighthouse keeper logs every trawler passing East Breakwater.');
    const events: string[] = [];
    await b.streamChatTurn('Ask the lighthouse keeper about the missing trawler', (e) => events.push(e), 'rp');
    expect(events).toContain('harness');
    const doc = JSON.parse(
      fs.readFileSync(path.join(wsRootOf(b), 'chats/session-01/chat_history.json'), 'utf8'),
    );
    expect(doc.messages.length).toBeGreaterThanOrEqual(2);
    expect(doc.files['notes/lighthouse.md'].auto_selected).toBe(true);
  });

  it('skips unreadable candidates entirely', async () => {
    const b = makeBackend();
    b.writeWorkspaceFile('notes/harbor.md', 'harbor bell harbor bell');
    b.setFilePermission('notes/harbor.md', '--');
    const res = await b.autoSelectHarness('harbor bell');
    expect(res.picked.map((p) => p.path)).not.toContain('notes/harbor.md');
  });
});
