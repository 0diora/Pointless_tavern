# Architecture

## Overview
Pointless Tavern blends **SillyTavern** roleplay workflows with a **Zed / opencode** coding harness layout:

```
┌─────────────────────────────────────────────────────────────────────────┐
│ Auto-hiding Top Toolbar (slide on hover/hotkey, pin, Cmd+K palette)     │
│ Vault/Workspace · Chat · Cards · Lorebooks · Presets · Settings · Insp. │
├───────────────────────────────────────────────┬─────────────────────────┤
│ Center Top Pane: Editor / Card Editor /       │ Right Drawer (shrinks)  │
│                  Subagent Task Tabs           │ - Cards Library Panel   │
├═════════ Draggable Divider (recoverable) ═════┤ - OR Inspector Panel    │
│ Center Bottom Pane: Event-Sourced RP Chat     │                         │
│                     + "Send to Subagent"      │                         │
├───────────────────────────────────────────────┴─────────────────────────┤
│ Bottom Resizable/Collapsible Terminal / Console Bar (logs + /commands)  │
└─────────────────────────────────────────────────────────────────────────┘
```

## Dual-Runtime IPC Bridge
All frontend calls go through `src/lib/ipc.ts`:
- **Tauri 2 Desktop (`npm run tauri dev`):** detects `window.__TAURI_INTERNALS__` and delegates to `@tauri-apps/api/core`'s `invoke()`. The Rust backend (`src-tauri/src/`) reads/writes files, runs macros, calls OpenAI-compatible endpoints via `reqwest`, and enforces permissions/diff approvals.
- **Live Browser Preview (`npm run dev`):** delegates to relative `/api/*` endpoints served by `server/api-plugin.ts` inside Vite's Node middleware. Same JSON contracts, real filesystem persistence inside `user/data/`, SSE streaming, and zero `localhost` calls from the browser.

## Module Parity (Rust ↔ TypeScript Preview Server)
| Concern | Rust (`src-tauri/src/`) | Node/TS Preview (`server/`) |
|---|---|---|
| Vault & workspace CRUD | `vault.rs` | `backend.ts` |
| Universal cards, Copy-to-Workspace, ST v2 | `cards.rs` | `backend.ts`, `st-adapter.ts` |
| ST Macros 2.0 + deterministic RNG | `macros.rs` | `macros.ts` |
| Prompt assembler & token budget | `prompt.rs` | `prompt-assembler.ts` |
| OpenAI-compatible SSE + Mock responder | `model.rs` | `llm.ts` |
| Event-sourced JSONL transcript | `transcript.rs` | `transcript.ts` |
| Typed tools, untrusted boundary, diffs, shell gate | `tools.rs` | `tools.ts` |
| Slash commands & console log buffer | `terminal.rs` | `backend.ts` |
| IPC command bindings | `commands.rs`, `lib.rs` | `api-plugin.ts` |

## Security & Untrusted-Input Boundary
1. **Path confinement:** all file operations validate resolved paths stay inside the active vault or workspace root (rejects `..` traversal and absolute escapes).
2. **Untrusted content tagging:** roleplay messages, cards, and lorebook entries are tagged `untrusted: true` in assembled context and tool inputs. They can **never** escalate permissions or unlock raw shell access.
3. **Opt-in shell gate:** `run_shell` and `/sh` are **disabled by default** (`allow_shell_tool: false`). Even when enabled in Settings, every run logs loudly with `[SHELL]` badge and records a proposal/confirmation trace.
4. **Diff-before-apply:** agent modifications (`create_card`, `update_card`, `patch_message`, `create_lore`, `write_file`) produce unified diffs in the Approvals queue (Inspector drawer) with Approve, Reject, and Undo.
5. **HTML section sandboxing:** rich/HTML card sections render inside `<iframe sandbox="allow-scripts">` with no same-origin privileges.
