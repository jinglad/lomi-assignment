// Integration tests: need a migrated scratch database in DATABASE_URL (see scripts/test-integration.sh).
import { readFileSync } from 'node:fs';
import { addVersion, createDocument, PrismaClient, retryDocument } from '@lomi/db';
import { expectedFieldsSchema } from '@lomi/shared';
import { afterAll, expect, it } from 'vitest';
import { parsePdf } from '../src/parse.js';
import { processVersion } from '../src/process.js';
import type { Extractor } from '../src/stub-extractor.js';

const fixture = (path: string) => readFileSync(new URL(`../../../fixtures/${path}`, import.meta.url));
const expected = expectedFieldsSchema.parse(JSON.parse(fixture('expected-fields.json').toString()));
const pdf = () => new Uint8Array(fixture('documents/invoice-001.pdf'));
const db = new PrismaClient();
afterAll(() => db.$disconnect());

const answers: Extractor = (fields, text) => ({
  prompt: 'the prompt',
  run: async () => ({
    rawResponse: 'the raw response',
    found: { [fields[0].field]: { value: 'INV-1', evidence: text.split('\n')[0] } },
  }),
});
const refuses: Extractor = () => ({
  prompt: 'the prompt',
  run: async () => {
    throw new Error('model refused');
  },
});

const stateOf = (versionId: string) =>
  db.documentVersion.findUniqueOrThrow({
    where: { id: versionId },
    include: { values: true, extractionAttempts: { orderBy: { attempt: 'asc' } } },
  });

it('extracts once: running the same version again changes nothing', async () => {
  const { version } = await createDocument(db, { type: 'invoice', title: 'itest', pdf: pdf() });

  expect(await processVersion(db, expected, answers, version.id)).toBe('extracted');
  expect(await processVersion(db, expected, answers, version.id)).toBe('skipped');

  const state = await stateOf(version.id);
  expect(state.values).toHaveLength(expected.invoice.length);
  expect(state.parsedText).toContain('Total Due: $5,230.29');
  expect(state.extractionAttempts).toHaveLength(1);
  expect(state.extractionAttempts[0]).toMatchObject({ prompt: 'the prompt', rawResponse: 'the raw response', error: null });
});

it('turns an extraction error into a failed version that a retry can finish', async () => {
  const { documentId, version } = await createDocument(db, { type: 'invoice', title: 'itest', pdf: pdf() });

  expect(await processVersion(db, expected, refuses, version.id)).toBe('failed');
  expect(await stateOf(version.id)).toMatchObject({ status: 'failed', error: 'model refused', values: [] });

  await retryDocument(db, documentId);
  expect(await processVersion(db, expected, answers, version.id)).toBe('extracted');
  const state = await stateOf(version.id);
  expect(state.extractionAttempts.map((a) => a.error)).toEqual(['model refused', null]);
});

it('does not call the model for a version superseded while it was being parsed', async () => {
  const { documentId, version } = await createDocument(db, { type: 'invoice', title: 'itest', pdf: pdf() });
  let calls = 0;
  const counting: Extractor = (fields, text) => {
    const request = answers(fields, text);
    return { ...request, run: () => (calls++, request.run()) };
  };

  const outcome = await processVersion(db, expected, counting, version.id, async (bytes) => {
    await addVersion(db, documentId, pdf());
    return parsePdf(bytes);
  });

  expect(outcome).toBe('discarded');
  expect(calls).toBe(0);
});

it('marks an unreadable PDF as failed with the parser message', async () => {
  const broken = new TextEncoder().encode('%PDF-1.7 not really');
  const { version } = await createDocument(db, { type: 'invoice', title: 'itest', pdf: broken });

  expect(await processVersion(db, expected, answers, version.id)).toBe('failed');
  expect((await stateOf(version.id)).error).toBeTruthy();
});
