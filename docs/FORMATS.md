# Vault, Workspace & Card Formats

Files on disk are the single source of truth. No database is required (SQLite index is optional post-MVP).

## Directory Layout
```
user/data/                         # Vault root
├── settings.json                  # AppSettings (model endpoint, opt-in flags)
├── global-vars.json               # Global macro variables ($var)
├── presets/                       # PromptPreset JSON files
│   ├── default-rp.json
│   └── agent-harness.json
├── cards/                         # Library store (read-only source of truth for copies)
│   ├── characters/                # Dynamic category folder
│   │   └── <card-id>/
│   │       ├── card.json          # Fixed tiny manifest
│   │       ├── avatar.svg         # Optional avatar image
│   │       └── sections/          # Arbitrary section content files
│   ├── worlds/
│   ├── scenarios/
│   └── monsters/                  # Adding any folder creates a UI category automatically
└── workspaces/                    # Independent roleplay projects (opened like Zed folders)
    └── <workspace-id>/
        ├── workspace.json
        ├── characters/            # Independent deep copies from Library
        ├── worlds/
        ├── scenarios/
        ├── lorebooks/*.json       # World Info / Lorebooks
        ├── chats/*.jsonl          # Append-only event-sourced transcripts
        └── assets/
```

## Universal Card Manifest (`card.json`)
A card is **never** tied to rigid SillyTavern Character v2 fields. It has a tiny fixed manifest (`id`, `name`, `category`, `tags`, `avatar`, `sections`, timestamps) plus arbitrary ordered **sections** of any type:
- `markdown` — prose, descriptions, personality notes, world lore
- `tags` — comma/newline-separated structured tags
- `image` — relative image path inside card folder
- `chat_examples` — dialogue examples (`<START>`, `{{user}}:`, `{{char}}:`)
- `json` / `yaml` — stat blocks, inventory, world state schemas
- `file` — reference to an arbitrary asset file in the card folder
- `html` — optional rich interactive widget rendered inside a sandboxed iframe

Each section may carry optional `prompt` metadata (`include_in_prompt`, `priority`, `role`, `depth`, `activation.always`, `activation.keywords`). Layout remains completely free; prompt metadata only instructs the prompt assembler.

See `schemas/card-manifest.schema.json`.

## Copy to Workspace Semantics
Clicking the green **Copy to workspace** button deep-copies the entire card directory (`cards/<category>/<card-id>/`) into `<workspace>/<category>/<card-id>/`.
- Never symlinks or moves the library original.
- Editing the workspace copy never mutates the library original.
- The library card displays an **In workspace** badge whenever `<workspace>/<category>/<card-id>/card.json` exists.

## SillyTavern Compatibility (Import/Export Adapter Only)
- **Character Card v2 (`chara_card_v2`) JSON & PNG:**
  - Reads PNG `tEXt` chunks (`chara` or `ccv3`, base64-encoded JSON) or raw JSON.
  - Maps `description`, `personality`, `scenario`, `first_mes`, `alternate_greetings`, `mes_example`, `system_prompt`, `post_history_instructions`, `creator_notes`, `extensions.depth_prompt`, and `character_book` into universal sections with matching `prompt.role` metadata.
  - Exporting back to v2 maps those roles back; any unknown custom sections are preserved under `extensions.pointless_tavern_sections` **and** reported as warnings in the import/export report.
- **World Info / Lorebook JSON:** maps ST `entries` object/array (`key`, `keysecondary`, `content`, `comment`, `order`, `constant`, `selective`, `disable`, `position`, `depth`) into `Lorebook`.

## Event-Sourced Transcript (`chats/<chat-id>.jsonl`)
Every line is a standalone JSON event (`schemas/transcript-event.schema.json`). Edits **never** overwrite prior text:
- `message_added` — appends a new message node linked to `parent_id`
- `message_revised` — appends a new revision onto an existing message
- `revision_selected` — switches active revision index (undo/redo non-destructively)
- `swipe_added` — appends an alternate assistant swipe
- `message_deleted` — soft-deletes/restores a message
- `branch_created` — forks a branch at `fork_message_id`
- `summary_updated` — records a rolling summary snapshot
- `var_updated` — records a local/global macro variable change
