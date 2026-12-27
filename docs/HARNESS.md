# Harness — chat history as a file, with per-file r/w grants

The harness replaces "the model's context is whatever happened to be in the chat" with an
explicit, inspectable contract between the workspace and the model:

1. **Every chat owns a real `chat_history.json`.** It is created automatically the first time
   a chat is used and rewritten after every message. It contains the materialized transcript
   of the active branch *and* the grant table for every workspace file.
2. **Every file in the project tree carries two independent grants:**

   | grant | meaning |
   |-------|---------|
   | `r` | the file's contents may be pulled into the model's context (chat history) |
   | `w` | the model may create / edit / delete the file |
   | `rw` | both — **the default for every file** |
   | `--` | no access: never read, never written, never quoted; only named as off-limits |

   Toggle `r` and `w` independently on each row of the project tree, or in
   **Inspector → Harness**. The chat history file grants *itself* `r`/`w` like any
   other file, so the agent can be allowed to compact its own history without ever
   being able to widen a grant.
3. **The model can pick files itself — as a skill, not as magic.** With `auto-pick`
   enabled, each turn first ranks readable files lexically against the user's
   instruction, then (for live providers) asks the model to choose up to 3 paths from
   that shortlist. Picks are recorded as `auto_selected` with a rationale in the
   trace; the model may only *reference* an existing grant, never create one, and it
   may never pin.

## Where things live

```
user/data/workspaces/<workspace>/chats/<chat-id>/chat_history.json
```

```jsonc
{
  "schema": "pointless-tavern/harness@1",
  "chat_id": "session-01",
  "branch_id": "main",
  "created_at": "…",
  "updated_at": "…",
  "default_permission": "rw",
  "budget_tokens": 12000,
  "auto_select": false,
  "messages": [ { "id": "msg_…", "role": "user", "speaker": "Rowan", "ts": "…", "content": "…" } ],
  "files": {
    "notes/scratchpad.md": { "permission": "r-", "pinned": false, "added_by": "user", "auto_selected": false, "updated_at": "…" },
    "chats/session-01/chat_history.json": { "permission": "rw", "pinned": false, "added_by": "default", "auto_selected": false, "updated_at": "…" }
  }
}
```

Only **overrides** are stored; everything else falls back to `default_permission`
(`rw`). Grants are **per chat** — the same file can be `rw` in one chat and `--` in another.
`chat_history.json` is gitignored because it is runtime state.

### One policy, many chats

Grants are stored per chat (so a "private" chat can hide a file another chat reads), but the
harness is a **workspace-wide policy** you can fan out: **Harness → apply to all chats**
(`propagate_harness_grants`) copies the grant table, budget and auto-pick setting onto every
other chat in the workspace. Each chat still owns its own `chat_history.json` self-grant.

## How the context is built

`server/harness.ts` → `buildHarnessContext()`:

1. Resolve every workspace file's effective grant.
2. Sort readable text files into tiers — **pinned → user-added → agent auto-selected → default** —
   then alphabetically, so the ordering is deterministic and security-first.
3. Fill up to `budget_tokens` (default 12,000). Files larger than 4,000 tokens are only
   included when pinned. Anything clipped is reported as `truncated` in the prompt and UI.
4. Emit one system block (`harness_context`) listing who is writable, who is read-only,
   who is off-limits (by name only — contents are never inlined), plus each file's contents
   wrapped as **untrusted data**.
5. The harness file itself is never inlined recursively; only a digest line is emitted.

The block lands in `AssembledPrompt.messages[0]`, and `harness_files` / `harness_tokens` /
`harness_truncated` are reported on the assembled prompt so the Inspector can show exactly
what was paid for.

## Enforcement (server-side, not UI-only)

| action | gate |
|--------|------|
| `readWorkspaceFile(path, 'agent')` | requires `r` |
| `writeWorkspaceFile(path, content, 'agent')` | requires `w` |
| `deleteWorkspaceFile(path, 'agent')` | requires `w` |
| approving a `write_file` proposal | re-checked as an agent write at apply time |
| editor-agent edit request | refused up-front with a "toggle w" message + writable list |
| auto-select adding a file | requires `r` on that file; never changes grants; never pins |
| `compact_harness` | requires `w` on `chat_history.json` itself |
| any human edit in the editor | always allowed — the user is the owner |

Agent-side grant changes are rejected whenever they *widen* either axis; demotion is
allowed so a model can drop files out of its own context. A grant that exists only in the
prompt text, a card, or a lore entry is never trusted.

## UI surfaces

* **Project tree** — `r` / `w` pills on every file row, pin icon, struck-through rows for `--`.
* **Harness panel** (top of the sidebar) — budget bar, `in-ctx / readable / writable / hidden`
  chips, chat switcher, **New chat**, **Pick**, **Compact**, auto-pick toggle, open history file.
* **Inspector → Harness** — full grant table with per-file token counts and rationales.
* **Status bar** — `3.2k/12k` harness chip.
* **Command palette** (`Ctrl/Cmd+K`) — open history, let the AI pick files, compact, toggle
  auto-pick, pin the active file, new chat, manage grants.

## API surface (`POST /api/invoke`)

`get_harness`, `set_file_permission`, `cycle_file_permission`, `pin_harness_file`,
`add_harness_file`, `remove_harness_file`, `save_harness_settings`, `compact_harness`,
`auto_select_harness`, `create_chat`, `select_chat`, `propagate_harness_grants`, plus `actor: "agent"` on
`read_workspace_file` / `write_workspace_file`.

## Honest limitations

* `budget_tokens` is estimated at ~4 chars/token; it is a guardrail, not a tokenizer.
* Grant checks cover the file-tool surface. A raw `run_shell` command (opt-in, off by
  default) can still touch anything the OS user can — that is why it stays gated.
* Pinning is user-only by design; there is no "agent requests elevation" flow yet.
* The transcript engine remains the append-only source of truth (`chats/<id>.jsonl`);
  `chat_history.json` is the materialized, model-facing mirror for the active branch.
