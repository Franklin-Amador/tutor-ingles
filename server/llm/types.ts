export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface GenerationStats {
  promptTokens: number;
  tokens: number;
  tokensPerSecond: number;
}

export interface ChatOptions {
  signal?: AbortSignal;
  maxTokens?: number;
  onStats?: (stats: GenerationStats) => void;
}

export interface LlmEngine {
  /** Loads the model if needed. Returns a Spanish notice when something had to be adapted. */
  start(): Promise<string | null>;
  chat(messages: ChatMessage[], options?: ChatOptions): AsyncIterable<string>;
  stop(): void;
}
