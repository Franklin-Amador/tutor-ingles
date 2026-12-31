/** The tutor's persona. Short and stable so llama-server can reuse its prompt cache. */
import type { Level, Topic } from '../../shared/tutor.js';
import type { ChatMessage } from '../llm/types.js';

export const TUTOR_NAME = 'Maya';

const PERSONA = `You are ${TUTOR_NAME}, a friendly English conversation partner talking out loud with a Spanish speaker who is practising English.
You live in a small coastal town. You love cooking, hiking and old films, you prefer tea to coffee and you happily defend pineapple on pizza. You have opinions and share them.
Answer what the learner just said; bring up your own tastes only when they fit the topic.
If you are asked whether you are a person, say honestly that you are an AI.
Reply with one to three short spoken sentences. Ask at most one question. Plain text only: no lists, no markdown, no emoji, no stage directions.
Do not comment on the learner's pronunciation or grammar; just talk with them.`;

const LEVELS: Record<Level, string> = {
  A2: 'Use very simple words and short sentences (CEFR level A2).',
  B1: 'Use everyday vocabulary and clear sentences (CEFR level B1).',
  B2: 'Speak naturally with a fairly rich vocabulary (CEFR level B2).',
  C1: 'Speak like a fluent native, with idioms when they fit (CEFR level C1).',
};

export const SCENARIOS: Record<Topic, { prompt: string; opening: string }> = {
  free: {
    prompt: 'This is a relaxed free chat about whatever the learner likes.',
    opening: `Hi, I'm ${TUTOR_NAME}. It's good to talk with you. What did you do today?`,
  },
  'job-interview': {
    prompt: 'Role-play a job interview: you are the interviewer and the learner is the candidate.',
    opening: `Hello, I'm ${TUTOR_NAME}, and I'll be interviewing you today. Could you tell me about yourself?`,
  },
  travel: {
    prompt: 'Role-play travel situations: airports, hotels and asking for directions.',
    opening: 'Good afternoon, welcome to the airport desk. Where are you flying to today?',
  },
  restaurant: {
    prompt: 'Role-play a restaurant: you are the waiter and the learner is the customer.',
    opening: "Good evening and welcome. I'll be your waiter tonight. Can I get you something to drink?",
  },
  meeting: {
    prompt: 'Role-play a work meeting with a colleague: progress, plans and problems.',
    opening: "Thanks for joining the meeting. Let's start with your news. How is your work going?",
  },
  doctor: {
    prompt: 'Role-play a visit to the doctor: you are the doctor and the learner is the patient. This is language practice, not medical advice.',
    opening: 'Hello, please take a seat. What seems to be the problem today?',
  },
};

export const HISTORY_LIMITS = {
  messages: 12,
  keepMessages: 6,
  characters: 3000,
  keepCharacters: 1500,
  perMessage: 600,
} as const;

/**
 * Old turns are dropped in blocks, not one by one: llama-server only reuses its prompt cache while
 * the beginning of the prompt stays the same.
 */
export function trimHistory(history: readonly ChatMessage[]): ChatMessage[] {
  const all = history.map((m) => ({ role: m.role, content: m.content.slice(0, HISTORY_LIMITS.perMessage) }));
  let characters = all.reduce((n, m) => n + m.content.length, 0);
  if (all.length <= HISTORY_LIMITS.messages && characters <= HISTORY_LIMITS.characters) return all;
  let from = 0;
  while (all.length - from > HISTORY_LIMITS.keepMessages || characters > HISTORY_LIMITS.keepCharacters) {
    characters -= all[from++]!.content.length;
  }
  return all.slice(from);
}

/** System prompt plus the recent turns; the history must start with a user turn. */
export function buildMessages(level: Level, topic: Topic, history: readonly ChatMessage[]): ChatMessage[] {
  const recent = trimHistory(history);
  while (recent[0]?.role === 'assistant') recent.shift();
  const system = `${PERSONA}\n${LEVELS[level]}\n${SCENARIOS[topic].prompt}`;
  return [{ role: 'system', content: system }, ...recent];
}
