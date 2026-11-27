// Integration tests: need a migrated scratch database in DATABASE_URL (see scripts/test-integration.sh).
// The model is mocked; parsing, evidence check, carry-over and every transition are real.
import { readFileSync } from 'node:fs';
import { countStates, reviewState } from '@lomi/core';
import { addVersion, createDocument, PrismaClient, retryDocument, reviewValue } from '@lomi/db';
import { expectedFieldsSchema } from '@lomi/shared';
import { afterAll, expect, it } from 'vitest';
import { parsePdf } from '../src/parse.js';
import { processVersion } from '../src/process.js';
import { answering, INVOICE_V1, INVOICE_V2, mockLlm, reply } from '../src/testing.js';

const fixture = (path: string) => readFileSync(new URL(`../../../fixtures/${path}`, import.meta.url));
const expected = expectedFieldsSchema.parse(JSON.parse(fixture('expected-fields.json').toString()));
const v1Pdf = () => new Uint8Array(fixture('documents/invoice-001.pdf'));
const v2Pdf = () => new Uint8Array(fixture('documents/invoice-001.v2.pdf'));
const db = new PrismaClient();
afterAll(() => db.$disconnect());

const newInvoice = () => createDocument(db, { type: 'invoice', title: 'itest', pdf: v1Pdf() });
const stateOf = (versionId: string) =>
  db.documentVersion.findUniqueOrThrow({
    where: { id: versionId },
    include: {
      values: { orderBy: { field: 'asc' }, include: { reviews: { orderBy: { id: 'desc' }, take: 1 } } },
      extractionAttempts: { orderBy: { attempt: 'asc' } },
    },
  });

it('extracts once, keeping the parsed text, prompt and raw reply', async () => {
  const { version } = await newInvoice();
  const llm = mockLlm(answering(INVOICE_V1));

  expect(await processVersion(db, expected, llm, version.id)).toBe('extracted');
  expect(await processVersion(db, expected, llm, version.id)).toBe('skipped');

  const state = await stateOf(version.id);
  expect(llm.requests).toHaveLength(1);
  expect(state.values).toHaveLength(5);
  expect(state.parsedText).toContain('Total Due: $5,230.29');
  expect(llm.requests[0]).toContain(state.parsedText);
  const [attempt] = state.extractionAttempts;
  expect(attempt.prompt).toContain('Total Due: $5,230.29');
  expect(attempt.rawResponse).toContain('end_turn');
  expect(attempt.error).toBeNull();
});

it('carries reviews to the revised invoice, leaving exactly due_date and total_amount pending', async () => {
  const { documentId, version } = await newInvoice();
  await processVersion(db, expected, mockLlm(answering(INVOICE_V1)), version.id);
  for (const value of (await stateOf(version.id)).values) {
    await reviewValue(
      db,
      value.id,
      value.field === 'vendor_name'
        ? { action: 'corrected', correctedValue: 'Meridian Office Supplies', note: 'trading name' }
        : { action: 'approved' },
    );
  }

  const next = await addVersion(db, documentId, v2Pdf());
  await processVersion(db, expected, mockLlm(answering(INVOICE_V2)), next.id);

  const { values } = await stateOf(next.id);
  const states = values.map((value) => [value.field, reviewState(value.reviews[0])]);
  expect(states).toEqual([
    ['due_date', 'pending'],
    ['invoice_number', 'carried_over'],
    ['issue_date', 'carried_over'],
    ['total_amount', 'pending'],
    ['vendor_name', 'carried_over'],
  ]);
  expect(countStates(values.map((value) => reviewState(value.reviews[0])))).toMatchObject({
    pending: 2,
    carriedOver: 3,
  });
  const vendor = values.find((value) => value.field === 'vendor_name')!;
  expect(vendor.reviews[0]).toMatchObject({ correctedValue: 'Meridian Office Supplies', note: 'trading name' });
  // Changed values link to what they replace; the earlier version keeps its own reviews.
  const due = values.find((value) => value.field === 'due_date')!;
  const before = await db.extractedValue.findUniqueOrThrow({
    where: { id: due.previousValueId! },
    include: { reviews: true },
  });
  expect(before).toMatchObject({ value: '2025-10-14', reviews: [{ action: 'approved' }] });
});

it('stores a hallucinated quote as a gap in the database', async () => {
  const { version } = await newInvoice();
  const answers = { ...INVOICE_V1, total_amount: ['9999.00', 'Total Due: $9,999.00'] as [string, string] };

  expect(await processVersion(db, expected, mockLlm(answering(answers)), version.id)).toBe('extracted');
  const total = (await stateOf(version.id)).values.find((value) => value.field === 'total_amount');
  expect(total).toMatchObject({ value: null, evidence: null, gapReason: expect.stringContaining('does not appear') });
});

it.each([
  ['a refusal', reply('', 'refusal'), /refused/],
  ['a truncated reply', reply('{"invoice_number":', 'max_tokens'), /cut off/],
  ['a malformed reply', reply('{"nope": 1}'), /malformed reply/],
  ['an empty reply', reply(''), /empty reply/],
])('fails the whole version on %s, with no values, and a retry can finish it', async (_, bad, message) => {
  const { documentId, version } = await newInvoice();
  const llm = mockLlm(bad, answering(INVOICE_V1));

  expect(await processVersion(db, expected, llm, version.id)).toBe('failed');
  const failed = await stateOf(version.id);
  expect(failed).toMatchObject({ status: 'failed', values: [] });
  expect(failed.error).toMatch(message);
  expect(failed.extractionAttempts[0].rawResponse).toBeTruthy();

  await retryDocument(db, documentId);
  expect(await processVersion(db, expected, llm, version.id)).toBe('extracted');
});

it('does not call the model for a version superseded while it was being parsed', async () => {
  const { documentId, version } = await newInvoice();
  const llm = mockLlm(answering(INVOICE_V1));

  const outcome = await processVersion(db, expected, llm, version.id, async (bytes) => {
    await addVersion(db, documentId, v2Pdf());
    return parsePdf(bytes);
  });

  expect(outcome).toBe('discarded');
  expect(llm.requests).toHaveLength(0);
});

it('does not blame the document when our own database fails: the claim is left to go stale', async () => {
  const { version } = await newInvoice();
  // Postgres going away between the model's reply and the write that records it.
  const flaky = db.$extends({
    query: {
      extractionAttempt: {
        update: ({ args, query }) => {
          if (args.data.rawResponse) throw new Error('Server has closed the connection.');
          return query(args);
        },
      },
    },
  }) as unknown as PrismaClient;

  const run = processVersion(flaky, expected, mockLlm(answering(INVOICE_V1)), version.id);

  await expect(run).rejects.toThrow('Server has closed the connection.');
  // Still `extracting`, so the reconciler will requeue it.
  expect(await stateOf(version.id)).toMatchObject({ status: 'extracting', error: null, values: [] });
});

it('marks an unreadable PDF as failed without calling the model', async () => {
  const broken = new TextEncoder().encode('%PDF-1.7 not really');
  const { version } = await createDocument(db, { type: 'invoice', title: 'itest', pdf: broken });
  const llm = mockLlm(answering(INVOICE_V1));

  expect(await processVersion(db, expected, llm, version.id)).toBe('failed');
  expect((await stateOf(version.id)).error).toBeTruthy();
  expect(llm.requests).toHaveLength(0);
});
