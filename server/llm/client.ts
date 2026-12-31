/** Streaming client for llama-server's OpenAI-compatible endpoint. */
import type { ChatMessage, ChatOptions } from './types.js';

export class LlmError extends Error {}

export async function* streamChat(
  baseUrl: string,
  apiKey: string,
  messages: ChatMessage[],
  options: ChatOptions = {},
): AsyncGenerator<string> {
  const response = await fetch(`${baseUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      messages,
      stream: true,
      cache_prompt: true,
      temperature: 0.7,
      top_p: 0.9,
      max_tokens: options.maxTokens ?? 110,
      chat_template_kwargs: { enable_thinking: false },
    }),
    signal: options.signal ?? null,
  });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new LlmError(`llama-server respondió HTTP ${response.status}`);
  }
  const decoder = new TextDecoder();
  let pending = '';
  // Leaving this loop early cancels the body, which makes llama-server stop generating.
  for await (const bytes of response.body) {
    pending += decoder.decode(bytes, { stream: true });
    if (pending.length > 1_000_000) throw new LlmError('Respuesta demasiado grande de llama-server.');
    const lines = pending.split('\n');
    pending = lines.pop()!;
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') return;
      let event: {
        error?: { message?: string };
        choices?: { delta?: { content?: unknown } }[];
        timings?: { prompt_n?: number; predicted_n?: number; predicted_per_second?: number };
      };
      try {
        event = JSON.parse(data);
      } catch {
        continue;
      }
      if (event.error) throw new LlmError(event.error.message ?? 'Error de llama-server');
      const text = event.choices?.[0]?.delta?.content;
      if (typeof text === 'string' && text) yield text;
      const t = event.timings;
      if (t?.predicted_n !== undefined) {
        options.onStats?.({
          promptTokens: t.prompt_n ?? 0,
          tokens: t.predicted_n,
          tokensPerSecond: t.predicted_per_second ?? 0,
        });
      }
    }
  }
}
