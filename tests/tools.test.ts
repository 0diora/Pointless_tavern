import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TavernBackend } from '../server/backend.ts';
import { EXAMPLE_TOOL_TEXT, parseToolText, validateToolDefinition } from '../server/tool-registry.ts';

const tmpDirs: string[] = [];
function makeLiveBackend(): TavernBackend {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-tools-'));
  tmpDirs.push(dir);
  fs.cpSync(path.resolve(process.cwd(), 'user/data'), dir, { recursive: true });
  fs.rmSync(path.join(dir, 'tools'), { recursive: true, force: true });
  fs.rmSync(path.join(dir, 'editor-tools.json'), { force: true });
  const b = new TavernBackend(dir);
  const s = b.getSettings();
  b.saveSettings({ ...s, model: { ...s.model, mode: 'openai_compatible', base_url: 'http://127.0.0.1:9/v1', model: 'm' } });
  return b;
}

/** Stub the HTTP call and remember the request body. */
function stubModel(message: Record<string, unknown>): { bodies: Record<string, unknown>[] } {
  const bodies: Record<string, unknown>[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init: { body: string }) => {
      bodies.push(JSON.parse(init.body));
      return new Response(JSON.stringify({ choices: [{ message }] }), { status: 200, headers: { 'content-type': 'application/json' } });
    }),
  );
  return { bodies };
}

afterEach(() => {
  vi.unstubAllGlobals();
  while (tmpDirs.length) fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
});

describe('Tool definitions', () => {
  it('accepts the example tool and rejects malformed ones with a readable reason', () => {
    expect(parseToolText(EXAMPLE_TOOL_TEXT).ok).toBe(true);
    expect(validateToolDefinition({ type: 'tool' }).ok).toBe(false);
    expect(parseToolText('{not json').ok).toBe(false);
    const badName = validateToolDefinition({ type: 'function', function: { name: 'has space', description: 'x', parameters: { type: 'object' } } });
    expect(badName.ok).toBe(false);
    const noParams = validateToolDefinition({ type: 'function', function: { name: 'ok', description: 'x', parameters: { properties: {} } } });
    expect(!noParams.ok && noParams.error).toMatch(/type": "object/);
  });
});

describe('Tool library', () => {
  it('saves, toggles for the editor, and removes a deleted tool from buttons', () => {
    const b = makeLiveBackend();
    b.saveToolText(EXAMPLE_TOOL_TEXT);
    expect(b.listToolLibrary().map((t) => [t.name, t.editor_active])).toEqual([['get_weather', false]]);
    b.setEditorToolActive('get_weather', true);
    expect(b.listToolLibrary()[0].editor_active).toBe(true);

    b.saveButton({ id: 'helper', label: 'Helper', tools: ['get_weather'] });
    expect(b.listButtons().find((x) => x.id === 'helper')?.tools).toEqual(['get_weather']);
    b.deleteTool('get_weather');
    expect(b.listToolLibrary()).toEqual([]);
    expect(b.listButtons().find((x) => x.id === 'helper')?.tools).toEqual([]);
  });

  it('refuses to save a broken tool', () => {
    const b = makeLiveBackend();
    expect(() => b.saveToolText('{"type":"function"}')).toThrow(/function/);
  });
});

describe('Calls to the model with tools', () => {
  it('sends the active tools and records any tool call a button receives', async () => {
    const b = makeLiveBackend();
    b.saveToolText(EXAMPLE_TOOL_TEXT);
    b.saveButton({ id: 'weather', label: 'Weather', tools: ['get_weather'], roleplay_output: false });
    const { bodies } = stubModel({
      content: 'Checking.',
      tool_calls: [{ id: 'c1', type: 'function', function: { name: 'get_weather', arguments: '{"city":"Santa Clara"}' } }],
    });

    const res = await b.runButton('weather', "What's the weather in Santa Clara?");

    expect((bodies[0].tools as { function: { name: string } }[])[0].function.name).toBe('get_weather');
    expect(res.tool_calls).toEqual([{ name: 'get_weather', arguments: '{"city":"Santa Clara"}' }]);
    expect(res.output).toBe('Checking.');
    expect(b.listButtonHistory('weather')[0].tool_calls).toEqual(res.tool_calls);
  });

  it('sends no tools field when the button has none', async () => {
    const b = makeLiveBackend();
    b.saveButton({ id: 'plain', label: 'Plain', tools: [] });
    const { bodies } = stubModel({ content: 'hello' });
    await b.runButton('plain', 'hi');
    expect(bodies[0].tools).toBeUndefined();
  });

  it('gives the editor agent its active tools and lists the calls it requested', async () => {
    const b = makeLiveBackend();
    b.saveToolText(EXAMPLE_TOOL_TEXT);
    b.setEditorToolActive('get_weather', true);
    const { bodies } = stubModel({
      content: 'Sure.',
      tool_calls: [{ function: { name: 'get_weather', arguments: '{"city":"Vienna"}' } }],
    });
    const res = await b.runEditorAgentTask('What is the weather in Vienna?', null);
    expect(bodies[0].tools).toBeDefined();
    expect(res.reply).toContain('Tool call requested: `get_weather`');
    expect(res.proposal).toBeNull();
  });
});
