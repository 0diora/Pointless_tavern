/**
 * Tools — OpenAI-style function definitions, written by the user as JSON.
 *
 *   { "type": "function", "function": { "name": "get_weather", "description": "...",
 *     "parameters": { "type": "object", "properties": {...}, "required": [...] } } }
 *
 * The library lives in user/data/tools/<name>.json. Editor-wide on/off state lives in
 * user/data/editor-tools.json. Each workflow button keeps its own list of tool names.
 * Calls the model makes are recorded; nothing executes them yet.
 */

export interface ToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export const TOOL_NAME_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;

/** Validate a user-written tool. Returns the cleaned definition or a readable error. */
export function validateToolDefinition(raw: unknown): { ok: true; tool: ToolDefinition } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') return { ok: false, error: 'Tool must be a JSON object.' };
  const tool = raw as Partial<ToolDefinition>;
  if (tool.type !== 'function') return { ok: false, error: 'Set "type" to "function".' };
  const fn = tool.function as Partial<ToolDefinition['function']> | undefined;
  if (!fn || typeof fn !== 'object') return { ok: false, error: 'Missing "function" object.' };
  if (typeof fn.name !== 'string' || !TOOL_NAME_PATTERN.test(fn.name)) {
    return { ok: false, error: '"function.name" must be 1–64 letters, digits, "_" or "-".' };
  }
  if (typeof fn.description !== 'string' || !fn.description.trim()) {
    return { ok: false, error: '"function.description" is required.' };
  }
  const params = fn.parameters;
  if (!params || typeof params !== 'object' || Array.isArray(params) || (params as { type?: unknown }).type !== 'object') {
    return { ok: false, error: '"function.parameters" must be a JSON Schema object with "type": "object".' };
  }
  return {
    ok: true,
    tool: { type: 'function', function: { name: fn.name, description: fn.description.trim(), parameters: params } },
  };
}

/** Parse the text typed into the tool window. */
export function parseToolText(text: string): { ok: true; tool: ToolDefinition } | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    return { ok: false, error: `Not valid JSON: ${err instanceof Error ? err.message : String(err)}` };
  }
  return validateToolDefinition(parsed);
}

export const EXAMPLE_TOOL_TEXT = JSON.stringify(
  {
    type: 'function',
    function: {
      name: 'get_weather',
      description: 'Get the current weather for a city',
      parameters: {
        type: 'object',
        properties: { city: { type: 'string' } },
        required: ['city'],
      },
    },
  },
  null,
  2,
);
