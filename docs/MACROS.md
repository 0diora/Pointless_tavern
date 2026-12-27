# Macro Engine (SillyTavern Macros 2.0 Compatible + Improvements)

Pointless Tavern includes a clean-room implementation of the **SillyTavern Macros 2.0** specification in both TypeScript (`server/macros.ts`) and Rust (`src-tauri/src/macros.rs`).

> **Attribution & License Note:** Macro names, execution flags, variable shorthand operators, and behavior were designed for compatibility with SillyTavern's public Macros 2.0 design (`SillyTavern/SillyTavern`, licensed AGPL-3.0). Pointless Tavern's parser, evaluator, and handlers are written cleanly from scratch in TypeScript and Rust without copying SillyTavern source files.

## Supported Syntax
- Basic: `{{char}}`, `{{user}}`, `{{date}}`, `{{time}}`, `{{isotime}}`, `{{isodate}}`, `{{weekday}}`
- Arguments: `{{roll::1d20+4}}`, `{{roll 2d6}}`, `{{random::north::south::east}}`, `{{pick::amber::slate}}`
- Nesting: `{{getvar::{{.slot}}}}`, `{{if {{getvar::flag}}}}yes{{/if}}`
- Scoped blocks:
  - `{{if cond}}then{{else}}other{{/if}}` (supports `!cond`, `.var`, `$var`, 0-arg macro names)
  - `{{setvar::name}}multi-line text{{/setvar}}`
  - `{{#setvar::name}}  preserves whitespace  {{/setvar}}`
  - `{{trim}}  text  {{/trim}}`
  - `{{// inline comment}}` and `{{//}}multi-line comment{{///}}`
- Execution flags:
  - `#` preserve whitespace inside scoped block
  - `/` closing block marker
  - `>` output filter pipe (`{{>char | upper}}`, `lower`, `trim`, `title`, `len`, `escape`, `truncate::24`)
  - `!`, `?`, `~` parsed and recorded in trace metadata
- Variable shorthand (both `.local` and `$global`):
  - Read: `{{.hp}}`, `{{$gold}}`
  - Set: `{{.hp = 12}}`
  - Add / subtract: `{{.hp += 4}}`, `{{.hp -= 3}}`, `{{.hp++}}`, `{{.hp--}}`
  - Default / assign: `{{.title ?? Wanderer}}`, `{{.title ??= Wanderer}}`, `{{.tag || none}}`, `{{.tag ||= none}}`
  - Comparisons: `==`, `!=`, `>=`, `>`, `<=`, `<`

## Built-in Macro Groups
- **Core:** `space`, `newline`, `noop`, `trim`, `if`, `else`, `input`, `maxPrompt`/`maxPromptTokens`, `maxContext`/`maxContextTokens`, `maxResponse`/`maxResponseTokens`, `reverse`, `//`/`comment`, `roll`, `random`, `pick`, `banned`, `outlet`
- **Variables (local & global):** `setvar`, `addvar`, `incvar`, `decvar`, `getvar`, `hasvar`/`varexists`, `deletevar`/`flushvar`, `setvarkey`/`setvarindex`, `getvarkey`/`getvarindex` (+ `global` equivalents)
- **Environment / Card:** `user`, `char`, `group`/`charIfNotGroup`, `groupNotMuted`, `notChar`, `charPrompt`, `charInstruction`, `charDescription`/`description`, `charPersonality`/`personality`, `charScenario`/`scenario`, `persona`, `mesExamplesRaw`, `mesExamples`, `charDepthPrompt`, `charCreatorNotes`/`creatorNotes`, `charFirstMessage`/`greeting`, `charVersion`/`version`/`char_version`, `model`, `original`, `isMobile`, `systemPrompt`
- **Chat:** `lastMessage`, `lastMessageId`, `lastUserMessage`, `lastCharMessage`, `firstIncludedMessageId`, `firstDisplayedMessageId`, `lastSwipeId`, `currentSwipeId`, `allChatRange`
- **Time:** `time`, `date`, `weekday`, `isotime`, `isodate`, `datetimeformat`, `idleDuration`/`idle_duration`, `timeDiff`
- **State:** `lastGenerationType`, `hasExtension`

## Pointless Tavern Improvements
1. **Deterministic Seeded RNG:** `mulberry32` seeded by `ctx.seed` makes `roll`, `random`, and `pick` reproducible in Inspector previews and tests (`pick` hashes macro text + seed for sticky selection).
2. **Resolution Trace & Diagnostics:** every macro call emits `{ step, raw, name, resolved, depth, flags, warning? }` displayed live in the Inspector drawer and `/macro` console command.
3. **Universal Card Section Lookup:** `{{section::Title}}` and `{{card::CardName::SectionTitle}}` inject sections from arbitrary user-defined cards without requiring ST v2 field names.
4. **Filter Pipes (`>` flag):** e.g., `{{>char | upper | truncate::10}}`.
5. **Loop Protection:** bounded recursion/expansion depth (`maxDepth = 16`, `maxSteps = 512`) emits warnings instead of hanging.
