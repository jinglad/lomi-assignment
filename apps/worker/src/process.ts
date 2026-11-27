import { toValueRows } from '@lomi/core';
import {
  claimVersion,
  commitExtraction,
  failExtraction,
  recordAttempt,
  saveParsedText,
  type PrismaClient,
} from '@lomi/db';
import type { ExpectedFields } from '@lomi/shared';
import { parsePdf } from './parse.js';
import type { Extractor } from './stub-extractor.js';

// Below the 2-minute stale threshold, so a live job is never mistaken for a dead one.
const DEADLINE_MS = 90_000;
const DISCARDED = 'discarded: superseded or taken over by a newer claim';

async function withDeadline<T>(work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('extraction timed out after 90s')), DEADLINE_MS);
  });
  try {
    return await Promise.race([work, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

/** claim -> parse -> extract -> commit. An extraction error becomes the `failed` status, never a throw. */
export async function processVersion(
  db: PrismaClient,
  expected: ExpectedFields,
  extractor: Extractor,
  versionId: string,
  parse = parsePdf,
) {
  const claim = await claimVersion(db, versionId);
  if (!claim) return 'skipped' as const;

  let outcome: 'extracted' | 'failed' | 'discarded';
  let error: string | null = null;
  try {
    const result = await withDeadline(
      (async () => {
        const fields = expected[claim.type];
        const parsedText = await parse(claim.pdf);
        const request = extractor(fields, parsedText);
        // Stored before the call, so a crash still leaves what was asked.
        await recordAttempt(db, claim, { prompt: request.prompt });
        // Last look before the paid call: a newer version may have arrived while we were parsing.
        if (!(await saveParsedText(db, claim, parsedText))) return null;
        const { rawResponse, found } = await request.run();
        await recordAttempt(db, claim, { rawResponse });
        return { parsedText, rows: toValueRows(fields, found) };
      })(),
    );
    const committed = result && (await commitExtraction(db, claim, result.parsedText, result.rows));
    outcome = committed ? 'extracted' : 'discarded';
    if (outcome === 'discarded') error = DISCARDED;
  } catch (cause) {
    error = cause instanceof Error ? cause.message : String(cause);
    outcome = (await failExtraction(db, claim, error)) ? 'failed' : 'discarded';
  }
  await recordAttempt(db, claim, { error, finishedAt: new Date() });
  return outcome;
}
