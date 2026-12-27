---
name: card-json-check
description: Check a character card.json for missing or empty required fields and report them.
---
When asked to check a card:
- Required: id, name, category. Report each one that is missing or empty.
- Sections should be non-empty strings. Report empty sections by name.
- Do not rewrite the card. List the problems as a short bullet list and suggest one fix each.
