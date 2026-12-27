# Pointless Tavern

A barebones agentic roleplay desktop harness — a cross between **SillyTavern** and a coding harness like **Zed / opencode**.

- **Desktop stack:** Tauri 2 + Rust (`src-tauri/`) + SolidJS + TypeScript + Vite (`src/`)
- **Live web preview bridge:** Local Node/Vite middleware (`server/`) implementing the exact same IPC contract over `/api/*` backed by real files under `user/data/`, so you can run and test everything immediately with just Node 22+.

## Quick Start

### Option A — Live Web Preview (Node 22+)
```bash
npm install
npm run dev
```
Open `http://localhost:5173`. Everything edits real files in `user/data/` (universal cards, workspace copies, lorebooks, append-only JSONL transcripts, presets, settings).

### Option B — Native Tauri 2 Desktop App
Prerequisites on your machine: Rust/Cargo (`rustup`) plus Tauri 2 OS dependencies (`webkit2gtk-4.1`, `gtk+-3.0`, `libsoup-3.0` on Linux; Xcode CLT on macOS; WebView2 on Windows).
```bash
npm install
npm run tauri:dev   # or: npx tauri dev
```

## Checks & Tests
```bash
npm run typecheck    # tsc --noEmit
npm test             # vitest run (macros, cards, ST import, revisions, RP smoke, tool gating, 45 connections, harness grants)
npm run build        # vite build
cargo test --manifest-path src-tauri/Cargo.toml   # Rust unit tests (requires Rust toolchain)
```

## What's Included
- **Auto-hiding top toolbar** (hover top edge or `Ctrl/Cmd+Shift+T` when unpinned, pin toggle, `Ctrl/Cmd+K` command palette, vault/workspace switcher, Chat / Cards / Lorebooks / Presets / Inspector / Console / Settings, RP / Agent mode pill).
- **Center split panes** with zero-height-recoverable draggable divider, edge restore buttons, double-click reset, and persisted sizing.
- **Top pane:** Workspace file tree + tabbed file editor + **Universal Card Section Editor** (add/rename/reorder/delete/edit arbitrary sections, optional prompt metadata, sandboxed HTML preview) + **Isolated Subagent Tabs** (scoped input packet, visible steps, Apply / Insert / Save as Card / New Branch / Discard).
- **Bottom pane:** Append-only **event-sourced RP transcript** (inline edits create revisions, `r1/r2` non-destructive undo/redo, branch creation, soft delete, streaming tokens, **Subagent** button right beside Send).
- **Right drawers (shrink center workspace):**
  - **Cards Library:** dynamic folder-driven categories (`characters`, `worlds`, `scenarios`, `monsters`, plus **+ Folder**), search & tag filters, click-to-preview (does not start a chat), ST actions (create/edit/duplicate/delete/import v2 JSON & PNG/export v2 JSON), **green Copy-to-Workspace icon**, and **In workspace** badge.
  - **Inspector:** Prompt preview (raw/resolved, token meter, untrusted tags, lore hits, macro sandbox + trace), State & Vars, Agent Trace, and Diffs/Approvals queue (Approve / Reject / Undo).
- **Bottom Console / Harness Bar:** collapsible/resizable log stream + slash command runner (`/help`, `/macro`, `/vars`, `/setvar`, `/cards`, `/copy`, `/prompt`, `/branch`, `/tools`, `/clear`, and opt-in `/sh`).
- **Model Gateway:** Built-in offline **Mock Responder** (default), **all 45 SillyTavern 1.20.1 connection methods** (26 chat-completion sources, 15 text-completion backends, KoboldAI Classic, NovelAI, AI Horde), saved Connection Profiles, a masked `secrets.json` key vault, live model listing and latency tests (see `docs/CONNECTIONS.md`).
- **Harness — chat history as a file:** every chat auto-creates `chats/<chat-id>/chat_history.json`; every file in the project tree carries independent **`r`** (may be pulled into the AI's context) and **`w`** (AI may edit it) grants, defaulting to `rw`, toggled right on the tree rows. A per-chat token budget decides what actually gets inlined, the model can *pick the files it needs itself* (asks permission-free, never widens a grant), and it can compact its own history only when `w` is granted on the history file. See `docs/HARNESS.md`.
- **Security defaults:** Path traversal confinement, untrusted-input tagging on RP/card/lore text, diff-before-apply agent edits, and **raw shell / web fetch tools disabled by default** (opt-in in Settings).

## Docs & Schemas
- `docs/PLAN.md` — Implementation plan & post-MVP backlog
- `docs/ARCHITECTURE.md` — Dual-runtime IPC bridge, module parity, security boundary
- `docs/FORMATS.md` — Vault, workspace, universal card manifest, ST v2 adapter, JSONL transcript events
- `docs/MACROS.md` — SillyTavern Macros 2.0 compatibility + improvements + attribution note
- `docs/CONNECTIONS.md` — All 45 SillyTavern 1.20.1 connection methods, endpoints, auth, profiles & secrets
- `docs/HARNESS.md` — Per-chat `chat_history.json`, per-file r/w grants, context budget & the auto-pick skill
- `schemas/` — JSON Schemas for cards, workspaces, presets, and transcript events
- `user/data/` — Ready-to-run sample vault (`Iron Harbor Chronicle`)

## Keybindings
- `Ctrl/Cmd + Shift + M` — Toggle **Editor ↔ Creative / RP** mode
- `Ctrl/Cmd + K` — Command & workspace file palette
- `Ctrl/Cmd + S` — Save active editor or card tab
- `Ctrl/Cmd + \`` — Toggle Console / Terminal bar
- `Ctrl/Cmd + Shift + T` — Toggle unpinned floating toolbar
- Double-click center divider (Creative mode) — Reset pane split to 44% / 56%
