/**
 * Editor skills — OpenCode / Claude Code style. A skill is a folder containing SKILL.md:
 *
 *   ---
 *   name: markdown-tidy
 *   description: One line on what it is for
 *   ---
 *   Instructions the agent follows while the skill is active.
 *
 * Skills live in user/data/skills/<folder>/SKILL.md. Which ones are active is stored in
 * user/data/editor-skills.json. Button skills are a separate system and are not handled here.
 */

export const MAX_SKILL_CHARS = 6000;

export interface ParsedSkill {
  name: string;
  description: string;
  body: string;
}

/** Minimal frontmatter reader: `key: value` lines between two `---` fences. */
export function parseSkillMarkdown(raw: string, fallbackName: string): ParsedSkill {
  const text = raw.replace(/\r\n/g, '\n');
  const meta: Record<string, string> = {};
  let body = text;
  if (text.startsWith('---\n')) {
    const end = text.indexOf('\n---', 4);
    if (end >= 0) {
      for (const line of text.slice(4, end).split('\n')) {
        const m = line.match(/^([A-Za-z_][\w-]*)\s*:\s*(.*)$/);
        if (m) meta[m[1]] = m[2].trim().replace(/^["']|["']$/g, '');
      }
      body = text.slice(end + 4).replace(/^\n/, '');
    }
  }
  return {
    name: slugSkillName(meta.name || fallbackName),
    description: meta.description ?? '',
    body: body.trim(),
  };
}

export function slugSkillName(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'skill';
}

/** Text block sent to the editor agent for the active skills, each capped in length. */
export function skillsPromptBlock(skills: ParsedSkill[]): string {
  return skills
    .map((s) => `## Skill: ${s.name}\n${s.description ? `${s.description}\n` : ''}${s.body.slice(0, MAX_SKILL_CHARS)}`)
    .join('\n\n');
}
