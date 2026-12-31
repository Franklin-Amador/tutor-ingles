/** Scripted tutor for tests and UI development. */
import type { ChatMessage, ChatOptions, LlmEngine } from './types.js';

const REPLIES = [
  'Oh, that sounds interesting. I love trying new things too. What did you enjoy most?',
  'Nice! I usually spend my weekends cooking. Do you like to cook?',
  'I see what you mean. Personally, I prefer mornings. When do you feel most awake?',
];

export function createFakeLlm(delayMs = 40): LlmEngine {
  let turn = 0;
  return {
    start: async () => null,
    stop: () => {},
    async *chat(_messages: ChatMessage[], options: ChatOptions = {}) {
      const words = REPLIES[turn++ % REPLIES.length]!.split(' ');
      for (const word of words) {
        await new Promise((r) => setTimeout(r, delayMs));
        options.signal?.throwIfAborted();
        yield `${word} `;
      }
      options.onStats?.({ promptTokens: 0, tokens: words.length, tokensPerSecond: 1000 / Math.max(delayMs, 1) });
    },
  };
}
