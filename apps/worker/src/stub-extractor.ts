// Phase 2 placeholder for the LLM call: fixed values, so the pipeline around it can be exercised.
import { setTimeout as delay } from 'node:timers/promises';
import type { FoundValue } from '@lomi/core';
import type { ExpectedField } from '@lomi/shared';

export type Extractor = (
  fields: ExpectedField[],
  parsedText: string,
) => {
  prompt: string;
  run: () => Promise<{ rawResponse: string; found: Record<string, FoundValue> }>;
};

/** Every field but the last is "found", quoting the document's first line; the last one is a gap. */
export const stubExtractor: Extractor = (fields, parsedText) => ({
  prompt: '(stub extractor: no prompt)',
  run: async () => {
    // Long enough to watch `extracting`, and to interrupt it on purpose.
    await delay(Number(process.env.STUB_DELAY_MS ?? 3000));
    const evidence = parsedText.split('\n')[0];
    const found = Object.fromEntries(
      fields.slice(0, -1).map(({ field }) => [field, { value: `stub ${field}`, evidence }]),
    );
    return { rawResponse: JSON.stringify(found), found };
  },
});
