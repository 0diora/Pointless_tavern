import type {
  AssembledMessage,
  AssembledPrompt,
  CardManifest,
  Lorebook,
  LoreEntry,
  MacroTraceEntry,
  PromptPreset,
  TranscriptMessage,
} from '../src/types/domain.ts';
import { expandMacros } from './macros.ts';

/** Rough token estimator (~4 chars per token + overhead). */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / 4) + 3;
}

export interface AssemblePromptInput {
  preset: PromptPreset;
  workspaceCards: CardManifest[];
  activeCard?: CardManifest | null;
  lorebooks: Lorebook[];
  messages: TranscriptMessage[];
  userName: string;
  persona: string;
  rollingSummary: string;
  localVars: Record<string, string>;
  globalVars: Record<string, string>;
  modelName: string;
  seed: number;
  currentInput?: string;
  /** Harness block: `r`-granted workspace files, already budgeted by server/harness.ts. */
  harness?: { markdown: string; files: string[]; tokens: number; truncated: boolean };
}

function matchLoreEntries(lorebooks: Lorebook[], scanText: string): LoreEntry[] {
  const lowered = scanText.toLowerCase();
  const seenIds = new Set<string>();
  const matched: LoreEntry[] = [];
  for (const book of lorebooks) {
    for (const entry of book.entries) {
      if (!entry.enabled) continue;
      if (seenIds.has(entry.id)) continue;
      if (entry.constant) {
        seenIds.add(entry.id);
        matched.push(entry);
        continue;
      }
      const primaryHit = entry.keys.some((k) => {
        if (!k.trim()) return false;
        return entry.case_sensitive ? scanText.includes(k) : lowered.includes(k.toLowerCase());
      });
      if (!primaryHit) continue;
      if (entry.selective && entry.secondary_keys?.length) {
        const secondaryHit = entry.secondary_keys.some((k) =>
          entry.case_sensitive ? scanText.includes(k) : lowered.includes(k.toLowerCase()),
        );
        if (!secondaryHit) continue;
      }
      seenIds.add(entry.id);
      matched.push(entry);
    }
  }
  return matched.sort((a, b) => b.insertion_order - a.insertion_order);
}

function cardSectionActivated(keywords: string[] | undefined, always: boolean | undefined, scanText: string): boolean {
  if (always !== false && (!keywords || keywords.length === 0)) return true;
  if (always) return true;
  const lowered = scanText.toLowerCase();
  return (keywords ?? []).some((k) => k.trim() && lowered.includes(k.toLowerCase()));
}

export function assemblePrompt(input: AssemblePromptInput): AssembledPrompt {
  const maxContext = input.preset.max_context_tokens || 4096;
  const maxResponse = input.preset.max_response_tokens || 512;
  const maxPrompt = Math.max(256, maxContext - maxResponse);
  const activeMsgs = input.messages.filter((m) => !m.deleted);
  const scanWindow = [
    ...activeMsgs.slice(-6).map((m) => m.content),
    input.currentInput ?? '',
  ].join('\n');

  const loreHits = matchLoreEntries(input.lorebooks, scanWindow);
  const macroTrace: MacroTraceEntry[] = [];
  const macroWarnings: string[] = [];
  const includedCards = new Set<string>();
  const localVars = { ...input.localVars };
  const globalVars = { ...input.globalVars };

  const resolve = (raw: string): string => {
    const res = expandMacros(raw, {
      user: input.userName,
      char: input.activeCard?.name ?? input.workspaceCards[0]?.name ?? 'Assistant',
      persona: input.persona,
      model: input.modelName,
      input: input.currentInput ?? '',
      maxPrompt,
      maxContext,
      maxResponse,
      activeCard: input.activeCard ?? input.workspaceCards[0] ?? null,
      workspaceCards: input.workspaceCards,
      messages: activeMsgs,
      localVars,
      globalVars,
      seed: input.seed,
    });
    Object.assign(localVars, res.local_vars);
    Object.assign(globalVars, res.global_vars);
    macroTrace.push(...res.trace);
    macroWarnings.push(...res.warnings);
    return res.output;
  };

  const fixedMessages: AssembledMessage[] = [];
  const historyBlocks: AssembledMessage[] = [];

  if (input.harness && input.harness.markdown.trim()) {
    fixedMessages.push({
      id: 'harness_context',
      label: `Harness (${input.harness.files.length} file${input.harness.files.length === 1 ? '' : 's'})`,
      role: 'system',
      raw_content: input.harness.markdown,
      content: input.harness.markdown,
      tokens: estimateTokens(input.harness.markdown),
      untrusted: true,
    });
    if (input.harness.truncated) {
      macroWarnings.push('Harness budget clipped one or more readable files (raise the budget or pin the file).');
    }
  }

  const blocks = [...input.preset.blocks].filter((b) => b.enabled).sort((a, b) => a.order - b.order);

  for (const block of blocks) {
    switch (block.kind) {
      case 'system_prompt':
      case 'post_history':
      case 'custom': {
        const raw = block.content ?? '';
        if (!raw.trim()) break;
        const resolved = resolve(raw);
        fixedMessages.push({
          id: block.id,
          label: block.label,
          role: block.role,
          raw_content: raw,
          content: resolved,
          tokens: estimateTokens(resolved),
        });
        break;
      }
      case 'persona': {
        if (!input.persona.trim()) break;
        const raw = `[Persona — ${input.userName}]\n${input.persona}`;
        const resolved = resolve(raw);
        fixedMessages.push({
          id: block.id,
          label: block.label,
          role: block.role,
          raw_content: raw,
          content: resolved,
          tokens: estimateTokens(resolved),
          untrusted: true,
        });
        break;
      }
      case 'lore_before':
      case 'lore_after': {
        const targetPos = block.kind === 'lore_before' ? 'before_char' : 'after_char';
        const items = loreHits.filter((e) => (e.position ?? 'before_char') === targetPos);
        if (!items.length) break;
        const raw = items.map((e) => `[Lore: ${e.comment}]\n${e.content}`).join('\n\n');
        const resolved = resolve(raw);
        fixedMessages.push({
          id: block.id,
          label: `${block.label} (${items.length})`,
          role: block.role,
          raw_content: raw,
          content: resolved,
          tokens: estimateTokens(resolved),
          untrusted: true,
        });
        break;
      }
      case 'card_section': {
        const allowedRoles = block.filter_roles ? new Set(block.filter_roles) : null;
        const chunks: { prio: number; text: string }[] = [];
        for (const card of input.workspaceCards) {
          for (const sec of card.sections) {
            if (!sec.prompt?.include_in_prompt) continue;
            if (allowedRoles && sec.prompt.role && !allowedRoles.has(sec.prompt.role)) continue;
            if (sec.prompt.role === 'examples' || sec.prompt.role === 'greeting') continue;
            if (!cardSectionActivated(sec.prompt.activation?.keywords, sec.prompt.activation?.always, scanWindow)) continue;
            includedCards.add(`${card.category}/${card.id}`);
            chunks.push({
              prio: sec.prompt.priority ?? 0,
              text: `[Card: ${card.name} — ${sec.title} | untrusted data]\n${sec.content}`,
            });
          }
        }
        if (!chunks.length) break;
        chunks.sort((a, b) => b.prio - a.prio);
        const raw = chunks.map((c) => c.text).join('\n\n');
        const resolved = resolve(raw);
        fixedMessages.push({
          id: block.id,
          label: `${block.label} (${chunks.length})`,
          role: block.role,
          raw_content: raw,
          content: resolved,
          tokens: estimateTokens(resolved),
          untrusted: true,
        });
        break;
      }
      case 'examples': {
        const exChunks: string[] = [];
        for (const card of input.workspaceCards) {
          for (const sec of card.sections) {
            if (sec.prompt?.include_in_prompt && sec.prompt.role === 'examples' && sec.content.trim()) {
              includedCards.add(`${card.category}/${card.id}`);
              exChunks.push(`[Examples: ${card.name}]\n${sec.content}`);
            }
          }
        }
        if (!exChunks.length) break;
        const raw = exChunks.join('\n\n');
        const resolved = resolve(raw);
        fixedMessages.push({
          id: block.id,
          label: block.label,
          role: block.role,
          raw_content: raw,
          content: resolved,
          tokens: estimateTokens(resolved),
          untrusted: true,
        });
        break;
      }
      case 'variables': {
        const entries = Object.entries(localVars);
        const gEntries = Object.entries(globalVars);
        if (!entries.length && !gEntries.length) break;
        const lines = [
          ...entries.map(([k, v]) => `local.${k}=${v}`),
          ...gEntries.map(([k, v]) => `global.${k}=${v}`),
        ];
        const raw = `[Variables]\n${lines.join('\n')}`;
        fixedMessages.push({
          id: block.id,
          label: block.label,
          role: block.role,
          raw_content: raw,
          content: raw,
          tokens: estimateTokens(raw),
        });
        break;
      }
      case 'rolling_summary': {
        if (!input.rollingSummary.trim()) break;
        const raw = `[Rolling Summary — untrusted]\n${input.rollingSummary}`;
        const resolved = resolve(raw);
        fixedMessages.push({
          id: block.id,
          label: block.label,
          role: block.role,
          raw_content: raw,
          content: resolved,
          tokens: estimateTokens(resolved),
          untrusted: true,
        });
        break;
      }
      case 'chat_history': {
        for (const msg of activeMsgs) {
          const role = msg.role === 'assistant' ? 'assistant' : 'user';
          const resolved = resolve(msg.content);
          historyBlocks.push({
            id: msg.id,
            label: `${msg.speaker} (${msg.role})`,
            role,
            raw_content: msg.content,
            content: resolved,
            tokens: estimateTokens(resolved),
            untrusted: true,
          });
        }
        break;
      }
    }
  }

  const messages = [...fixedMessages];
  const historyBlockIdx = blocks.findIndex((b) => b.kind === 'chat_history');
  if (historyBlockIdx >= 0) {
    // Reserve budget for fixed blocks first, then fill recent chat history from newest backward
    const fixedTokens = fixedMessages.reduce((acc, m) => acc + m.tokens, 0);
    const remainingBudget = Math.max(64, maxPrompt - fixedTokens);
    const keptHistory: AssembledMessage[] = [];
    let usedHistory = 0;
    for (let i = historyBlocks.length - 1; i >= 0; i--) {
      const h = historyBlocks[i];
      if (usedHistory + h.tokens <= remainingBudget || keptHistory.length === 0) {
        keptHistory.unshift(h);
        usedHistory += h.tokens;
      } else {
        break;
      }
    }
    const dropped = historyBlocks.length - keptHistory.length;
    if (dropped > 0) {
      macroWarnings.push(`Token budget trimmed ${dropped} older message(s) to fit ${maxPrompt} prompt tokens.`);
    }

    const postHistoryBlocks = blocks.slice(historyBlockIdx + 1).map((b) => b.id);
    const insertAt = messages.findIndex((m) => postHistoryBlocks.includes(m.id));
    if (insertAt >= 0) {
      messages.splice(insertAt, 0, ...keptHistory);
    } else {
      messages.push(...keptHistory);
    }
  }

  const totalTokens = messages.reduce((acc, m) => acc + m.tokens, 0);

  return {
    preset_id: input.preset.id,
    messages,
    total_tokens: totalTokens,
    max_prompt_tokens: maxPrompt,
    max_context_tokens: maxContext,
    max_response_tokens: maxResponse,
    activated_lore: loreHits.map((e) => e.comment),
    included_cards: [...includedCards],
    macro_trace: macroTrace,
    macro_warnings: macroWarnings,
    seed: input.seed,
    built_at: new Date().toISOString(),
    harness_files: input.harness?.files ?? [],
    harness_tokens: input.harness?.tokens ?? 0,
    harness_truncated: input.harness?.truncated ?? false,
  };
}
