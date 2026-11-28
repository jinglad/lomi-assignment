import Anthropic from '@anthropic-ai/sdk';
import type { ExtractionRequest, ModelReply } from '@lomi/core';

export type Llm = {
  model: string;
  call: (request: ExtractionRequest, signal: AbortSignal) => Promise<ModelReply>;
};

const DEFAULT_MODEL = 'claude-haiku-5-5';
const REQUEST_TIMEOUT_MS = 60_000;

/** The SDK retries rate limits and server errors itself; anything that still fails, fails the version. */
export function anthropicLlm(): Llm {
  // EXTRACTION_BASE_URL lets the failure scenarios run against a fake model, free and deliberately slow.
  const client = new Anthropic({ baseURL: process.env.EXTRACTION_BASE_URL || undefined, timeout: REQUEST_TIMEOUT_MS });
  return {
    model: process.env.EXTRACTION_MODEL || DEFAULT_MODEL,
    call: async (request, signal) => {
      if (!process.env.ANTHROPIC_API_KEY) {
        throw new Error('ANTHROPIC_API_KEY is not set: add it to .env, run `docker compose up -d`, then retry');
      }
      return client.messages.create(request, { signal });
    },
  };
}
