# Pointless Tavern — Implementation Plan

Barebones agentic roleplay desktop harness combining SillyTavern concepts with a Zed/opencode coding harness layout.

## Stack & Dual-Runtime Strategy
- **Target desktop stack:** Tauri 2 + Rust (`src-tauri/`) + SolidJS + TypeScript + Vite (`src/`).
- **Live web preview bridge:** Because this sandbox has Node 22 / npm / gcc / Python (no `rustc`, `cargo`, or `webkit2gtk-4.1`), we implement:
  1. The **full Tauri 2 + Rust backend** in `src-tauri/` (modular Rust crates/modules + unit tests matching every IPC command).
  2. A **local Node/Vite API middleware** (`server/`) implementing the exact same IPC contract over `/api/*`, backed by real files under `user/data/`, so the entire SolidJS app runs, edits real files, streams chat, executes agent tools, and runs Vitest suites live right now.
- **IPC abstraction:** `src/lib/ipc.ts` detects `window.__TAURI_INTERNALS__` and routes to `@tauri-apps/api/core` `invoke()` in Tauri, or `fetch('/api/...')` in browser preview.

## Vertical Slices

### Slice 1 — Scaffolding, Docs, Schemas & Sample Vault
- [x] `docs/PLAN.md`
- [x] `package.json`, `tsconfig.json`, `vite.config.ts`, `vitest.config.ts`, `index.html`, `src/index.css`
- [x] JSON schemas (`schemas/`) and docs (`docs/ARCHITECTURE.md`, `docs/FORMATS.md`, `docs/MACROS.md`)
- [x] Sample vault in `user/data/` with dynamic categories (`characters/`, `worlds/`, `scenarios/`, `monsters/`), presets, global vars, and sample workspace `iron-harbor-chronicle/` (including one copied card, lorebook, and event-sourced JSONL transcript with revisions)

### Slice 2 — ST Macros 2.0 Engine (Clean-Room Port + Improvements)
- [x] Reference SillyTavern Macros 2.0 spec (`MacroFlags`, `MacroLexer`, core/variable/env/chat/time/state definitions)
- [x] Clean-room TypeScript engine (`server/macros.ts`) & matching Rust engine (`src-tauri/src/macros.rs`)
- [x] Variable shorthand (`.local`, `$global`, `=`, `+=`, `-=`, `++`, `--`, `??`, `??=`, `||`, `||=`, `==`, `!=`, `<`, `<=`, `>`, `>=`)
- [x] Scoped blocks (`{{if}}...{{else}}...{{/if}}`, `{{setvar::k}}...{{/setvar}}`, `{{trim}}...{{/trim}}`, `{{//}}...{{///}}`)
- [x] Execution flags (`#` preserve whitespace, `/` close, `>` filter pipe with safe transforms)
- [x] Improvements: deterministic seeded RNG (`roll`, `random`, `pick`), resolution trace & diagnostics, universal card `{{section::Title}}` lookup, recursion depth cap
- [x] Vitest suite `tests/macros.test.ts`

### Slice 3 — Vault, Workspace, Universal Cards & ST v2 Import/Export
- [x] Folder-driven category discovery (`user/data/cards/<any-folder>/<card>/`)
- [x] Universal sectioned card format (`card.json` manifest + separate content files, arbitrary sections with optional prompt semantics)
- [x] Copy-to-workspace (deep copy into `<workspace>/<category>/<card>/`, never moves/links library original, tracks `inWorkspace`)
- [x] SillyTavern Character v2 JSON & PNG `tEXt` (`chara` / `ccv3`) import/export adapter + World Info/Lorebook JSON import/export (logs warnings on unknown sections)
- [x] Matching Rust modules: `vault.rs`, `cards.rs`
- [x] Vitest suites `tests/cards-copy.test.ts` & `tests/st-import.test.ts`

### Slice 4 — Event-Sourced Transcript, Prompt Assembler & Model Gateway
- [x] Append-only JSONL transcript events (`message_added`, `message_revised`, `message_deleted`, `branch_created`, `swipe_added`, `summary_updated`, `var_updated`)
- [x] Revisions/undo/branch tree reconstruction without silently overwriting history
- [x] ST-compatible prompt presets & context builder (workspace cards + lore keyword retrieval + rolling summary + recent turns + variables + token budget + resolved prompt log)
- [x] OpenAI-compatible SSE streaming client (llama-server default `http://127.0.0.1:8080/v1`, Ollama, OpenAI, etc.) + built-in **Mock LLM** responder (supports both RP streaming and Agent tool calls out of the box!)
- [x] Matching Rust modules: `transcript.rs`, `prompt.rs`, `model.rs`
- [x] Vitest suite `tests/transcript.test.ts`

### Slice 5 — Agent Mode, Typed Tools, Approvals, Subagents & Console
- [x] Typed domain tools (`create_card`, `update_card`, `patch_message`, `branch_chat`, `create_lore`, `read_file`, `write_file`, `fetch_url`) + **opt-in visibly gated** `run_shell`
- [x] Untrusted input boundary: roleplay/lore/card text is tagged as untrusted data and can never grant tool permissions or enable shell execution
- [x] Diff/proposal queue with Approve / Reject / Undo
- [x] Isolated subagent sessions (explicit input packet, scoped permissions, visible tool steps, artifact actions: apply / insert / replace / save as card / new branch / discard)
- [x] Slash command runner (`/help`, `/macro`, `/vars`, `/setvar`, `/cards`, `/copy`, `/branch`, `/preset`, `/prompt`, `/clear`, `/sh` gated)
- [x] Matching Rust modules: `tools.rs`, `terminal.rs`, `commands.rs`
- [x] Vitest suite `tests/prompt-tools.test.ts`

### Slice 6 — SolidJS Harness UI
- [x] Zed/opencode dark harness aesthetic (`src/index.css`)
- [x] Auto-hiding top toolbar (slides down on top-edge hover or `Ctrl/Cmd+Shift+T`, pin toggle, `Ctrl/Cmd+K` palette, vault/workspace switcher, Chat / Cards / Lorebooks / Presets / Settings / Inspector, model & RP/Agent mode selector)
- [x] Center split panes with zero-height-recoverable draggable divider, edge restore chevrons, double-click reset, persisted sizes in `localStorage`
- [x] Top pane: tabbed workspace file editor + **Universal Card Section Editor** (arrow reorder, add/rename/delete/edit sections, prompt metadata, sandboxed HTML preview) + **Subagent task tabs**
- [x] Bottom pane: event-sourced RP transcript (edit creates revision, revision switcher, branch creation, undo, streaming, **"Subagent"** button beside Send)
- [x] Right drawers (shrink center): **Cards Library** (dynamic folders, search, tags, preview w/o starting chat, ST actions, **green Copy to Workspace button**, in-workspace badge) and **Inspector** (resolved prompt + token meter + macro trace, world state/vars, agent trace, diffs/approvals)
- [x] Bottom resizable/collapsible **Terminal/Console Bar** (agent/tool/shell/prompt-debug logs + slash command input)

### Slice 7 — Verification & Polish
- [x] `npm run typecheck` (`tsc --noEmit`)
- [x] `npm test` (`vitest run` including scripted RP smoke fixture)
- [x] `npm run build` (`vite build`)
- [x] Live dev server check via `start_process` + HTTP/API smoke test
- [x] Note Rust/Tauri native build caveat in `README.md` and final summary (sandbox lacks `rustc`/`cargo`/`webkit2gtk-4.1`)

## Next Steps (Post-MVP Backlog)
- SQLite index cache for fast full-text search across large card libraries
- Native drag-and-drop PNG card dropzone & zip bundle export
- Streaming tool-call delta rendering & multi-turn agent loop cancellation
- Real tokenizer (`tiktoken-rs` / llama.cpp `/tokenize`) replacing heuristic ~4-chars/token estimate
- Local vector/embedding lore retrieval alongside keyword & regex matching
- Sandboxed QuickJS/iframe plugin API for rich interactive card sections
- Automated Rust `cargo test` & Tauri CI workflow (GitHub Actions) across Linux/macOS/Windows
