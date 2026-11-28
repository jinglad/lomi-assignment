import { buildExtractionRequest, parseExtractionReply, toValueRows } from '@lomi/core';
import {
  claimVersion,
  commitExtraction,
  failExtraction,
  recordAttempt,
  saveParsedText,
  type PrismaClient,
} from '@lomi/db';
import { ExtractionOutcome, type ExpectedFields } from '@lomi/shared';
import type { Llm } from './llm.js';
import { parsePdf } from './parse.js';

// Below the default stale window, so a live job is not mistaken for a dead one.
const DEADLINE_MS = 90_000;
const DISCARDED = 'discarded: superseded or taken over by a newer claim';

/** The document's or the model's fault. Only this makes a version `failed`. */
class ExtractionError extends Error {}

async function step<T>(work: () => T | Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (cause) {
    throw new ExtractionError((cause as Error).message);
  }
}

/**
 * claim -> parse -> call the model -> check evidence -> commit.
 * A parse or model error becomes the `failed` status. Anything else (our database going away during a
 * restart, say) is thrown, leaving the claim to go stale so the reconciler retries it.
 */
export async function processVersion(
  db: PrismaClient,
  expected: ExpectedFields,
  llm: Llm,
  versionId: string,
  parse = parsePdf,
) {
  const claim = await claimVersion(db, versionId);
  if (!claim) return ExtractionOutcome.Skipped;

  let outcome: ExtractionOutcome = ExtractionOutcome.Discarded;
  let error: string | null = null;
  const deadline = AbortSignal.timeout(DEADLINE_MS);
  try {
    const fields = expected[claim.type];
    const parsedText = await step(() => parse(claim.pdf));
    const request = buildExtractionRequest(llm.model, fields, parsedText);
    // Stored before the call, so a crash still leaves what was asked.
    await recordAttempt(db, claim, { prompt: JSON.stringify(request) });

    // Last look before the paid call: a newer version may have arrived while we were parsing.
    if (await saveParsedText(db, claim, parsedText)) {
      const reply = await step(() => llm.call(request, deadline));
      // Stored before it is judged, so a refusal or a bad reply can be read afterwards.
      await recordAttempt(db, claim, { rawResponse: JSON.stringify(reply) });
      const rows = await step(() => toValueRows(fields, parseExtractionReply(reply, fields), parsedText));
      if (await commitExtraction(db, claim, { parsedText, fields, rows })) outcome = ExtractionOutcome.Extracted;
    }
    if (outcome === ExtractionOutcome.Discarded) error = DISCARDED;
  } catch (cause) {
    if (!(cause instanceof ExtractionError)) throw cause;
    error = deadline.aborted ? 'the model call timed out after 90s' : cause.message;
    outcome = (await failExtraction(db, claim, error)) ? ExtractionOutcome.Failed : ExtractionOutcome.Discarded;
  }
  await recordAttempt(db, claim, { error, finishedAt: new Date() });
  return outcome;
}
