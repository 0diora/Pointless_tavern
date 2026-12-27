/**
 * Dual-mode IPC bridge:
 *  - Inside Tauri 2 desktop app: calls `@tauri-apps/api/core` invoke()
 *  - Inside browser / Vite preview: calls relative `/api/invoke` & `/api/chat/stream`
 */

declare global {
  interface Window {
    __TAURI_INTERNALS__?: unknown;
  }
}

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__);
}

export async function ipcInvoke<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  if (isTauriRuntime()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<T>(cmd, args);
  }
  const res = await fetch('/api/invoke', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cmd, args }),
  });
  const json = (await res.json()) as { ok: boolean; data?: T; error?: string };
  if (!res.ok || !json.ok) {
    throw new Error(json.error ?? `IPC failed: ${cmd}`);
  }
  return json.data as T;
}

export async function streamChatTurn(
  content: string,
  mode: 'rp' | 'agent',
  onEvent: (event: string, data: unknown) => void,
): Promise<void> {
  if (isTauriRuntime()) {
    // Tauri desktop uses invoke + event listener fallback
    const { invoke } = await import('@tauri-apps/api/core');
    const result = await invoke<{ text?: string; transcript?: unknown; prompt?: unknown; proposal?: unknown }>(
      'send_chat_turn',
      { content, mode },
    );
    if (result.prompt) onEvent('prompt', result.prompt);
    if (result.text) onEvent('token', { text: result.text });
    if (result.transcript) onEvent('transcript', result.transcript);
    if (result.proposal) onEvent('proposal', result.proposal);
    onEvent('done', { mode });
    return;
  }

  const res = await fetch('/api/chat/stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content, mode }),
  });
  if (!res.ok || !res.body) {
    throw new Error(`Stream error: ${res.status} ${res.statusText}`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const frames = buffer.split('\n\n');
    buffer = frames.pop() ?? '';
    for (const frame of frames) {
      let ev = 'message';
      let dataLine = '';
      for (const line of frame.split('\n')) {
        if (line.startsWith('event:')) ev = line.slice(6).trim();
        else if (line.startsWith('data:')) dataLine += line.slice(5).trim();
      }
      if (dataLine) {
        try {
          onEvent(ev, JSON.parse(dataLine));
        } catch {
          onEvent(ev, dataLine);
        }
      }
    }
  }
}
