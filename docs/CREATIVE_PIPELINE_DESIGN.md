# Creative pipeline — design decisions (not yet implemented)

Status: **baseline implemented** (buttons, per-button grants, run pipeline, roleplay field,
context-overfilled banner). Items marked *Not yet* are still open.

## Implemented baseline

- `server/buttons.ts`: r tri-state cycle, normalisation, context planning (hard files
  refuse the run when they overflow; soft files fill the rest), outside-path check,
  parsing of the `{"writes":[...]}` block.
- `server/backend.ts`: `listButtons` (seeds Director + Novel Writer on first use),
  `saveButton` (merges partial saves), `deleteButton`, `runButton`, `listRoleplay`.
  Stored per workspace: `buttons.json`, `roleplay.jsonl`, `buttons/<id>/history.jsonl`.
- UI: button bar above the composer (▶ run with the text box as input, gear to edit,
  `+ Button`), button editor (prompt, role, file tree with r tri-state and w, skills,
  outside switch + paths, internet switch, roleplay switch), roleplay field shows
  entries from roleplay-switched buttons, red banner at top centre on overflow.
- The left project tree has no r/w switches. The Inspector's Harness tab no longer lists
  grants.

## Editor skills (bottom-bar dock, separate from buttons)

- Folders under `user/data/skills/<name>/SKILL.md` (OpenCode / Claude Code style:
  frontmatter `name` and `description`, then instructions).
- Activation is stored in `user/data/editor-skills.json`.
- When a skill is active and a live model is connected, the editor agent answers
  through the model with the active skills as instructions. Otherwise the rule-based
  agent runs as before.
- Two example skills ship in the vault: `markdown-tidy` and `card-json-check`.

## Not yet (honest gaps)

- Internet switch is stored only; nothing enforces it.
- Button skills: not built. The user will define them per button later. The button editor has no skills list for now.
- Budget is a fixed 12,000 tokens (not yet user-configurable).
- The overflow banner fires only from button runs, not from the RP Send button.
- Per-button output history is written, but not shown in the UI.
- Legacy chat harness grants still exist for the RP Send path, with no UI to edit them.
- The UI has not been viewed in a browser; checks were tests plus live API calls.

## Principles

- **One timeline.** All character cards and world state live in one shared store.
  Every button works against that same timeline.
- **No automatic runs.** Every action is a button the user presses. The user builds
  their own workflow out of buttons ("pipes"). The AI only does what the button it was
  given asks for.
- **No chat history in prompts.** The prose writer never receives the running dialogue.
  Continuity comes from character cards, world state, and the Director's plan.
- **Output history is a file, not context.** Each button can keep an output history
  file. The user decides per button whether that file is readable by the AI (default: no).
- **Human prose is not written directly into the story.** The user's text is saved to a
  file. A separate button applies it to the user's persona file, the same way character
  cards are updated.

## Buttons

- Each pipeline step is a button: Director, Novel Writer, Character Updater,
  Persona Updater, and any the user adds later.
- Each button has its own **settings** (opened via a "+" on the button):
  1. **File tree with grants.** A copy of the workflow file tree, unique to that button.
     Each file has its own read/write state. The left-hand project tree shows no grant
     switches.
  2. **Skills.** Per button.
  3. **System prompt box.** Includes a pattern for how to edit files, and a role selector.
     Default role: `user`.
  4. **Output history.** Per button. Read by the AI only if the user switches it on.
     Default: off.
- The user's input is always one message in the prompt, and it always carries the
  button's system prompt.

## File permissions

- **`r` has three states, cycled by clicking:** off → green → red.
  - **green `r` = soft read.** The file is available to the AI.
  - **red `r` = hard read.** The file must be placed into the AI's context immediately.
- **`w` has two states:** off / on.
- Every file in a button's tree shows its `[r|w]` pair. Hovering a switch shows an
  info tip explaining it.
- A file with no `r` must never appear in the AI's context.
- **Outside-workspace access:** a switch at the bottom bar, **off by default**. When on,
  the button can read and/or write only the paths it is given. Optional path list.
- Creating new files is allowed in the workflow.

## Button roles in the pipeline (examples from the user)

- **Director:** writes its plan into a file. The file name is set in the Director's
  system prompt, not hard-coded (for example `plan.txt`). Director's system prompt
  requires it to create or rewrite that file.
- **Novel Writer:** system prompt tells it to write the next turn from the plan file.
  Its output goes into the roleplay field, the only place prose is shown to the user.
  It also writes its output history file.
- **Character Updater:** reads the latest prose and updates only the characters that
  appear in it. Example: a character who was standing and is now sitting gets that
  change applied. Canon is not changed.
- **Persona Updater:** reads the user's own saved text and updates the user's persona
  file the same way.

## Open points

1. **Hard `r` that does not fit the budget.** Not decided. What happens when hard-`r`
   files exceed the budget: stop the run with a message, or something else?
2. **Shared files.** Files on disk are shared. Each button has its own grant on each file.
   Confirm this model.
3. **Outside-workspace path list.** Folders or single files? Not decided.
4. **Canon fields.** Which card fields are locked. Not decided.
5. **Roleplay field and beats.** Not decided whether the Novel Writer's output is
   appended there and how many prior beats each run sends. The user's earlier spec said
   1–2 beats.
6. **Swipe and rollback.** Out of scope now; the user will specify later.
