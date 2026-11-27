// Integration tests: need a migrated scratch database in DATABASE_URL (see scripts/test-integration.sh).
import {
  addVersion,
  claimVersion,
  commitExtraction,
  createDocument,
  failExtraction,
  PrismaClient,
  reviewValue,
} from '@lomi/db';
import { afterAll, expect, it } from 'vitest';
import { listDocuments, loadDocument } from '../src/document-view.js';

const db = new PrismaClient();
afterAll(() => db.$disconnect());
const pdf = new Uint8Array([1]);

it('lists each document with its current version and that version review progress', async () => {
  await db.$executeRaw`TRUNCATE "Document", "DocumentVersion", "ExtractionAttempt", "ExtractedValue", "Review" CASCADE`;
  const { documentId, version } = await createDocument(db, { type: 'invoice', title: 'listed', pdf });
  await commitExtraction(db, (await claimVersion(db, version.id))!, {
    parsedText: 'line',
    fields: [],
    rows: [
      { field: 'a', value: '1', evidence: 'line', gapReason: null },
      { field: 'b', value: null, evidence: null, gapReason: 'not found' },
    ],
  });
  const value = await db.extractedValue.findFirstOrThrow({ where: { field: 'a' } });
  await reviewValue(db, value.id, { action: 'approved' });

  expect(await listDocuments(db)).toEqual([
    {
      id: documentId,
      type: 'invoice',
      title: 'listed',
      version: { number: 1, status: 'extracted', error: null, claimedAt: expect.any(String) },
      reviewableVersion: 1,
      progress: { total: 2, pending: 1, approved: 1, corrected: 0, carriedOver: 0 },
    },
  ]);

  // A newer version that has not produced values leaves v1 as the one to review.
  const next = await addVersion(db, documentId, pdf);
  const stillV1 = { reviewableVersion: 1, progress: { total: 2, pending: 1, approved: 1 } };
  expect((await listDocuments(db))[0]).toMatchObject({ version: { number: 2, status: 'queued' }, ...stillV1 });

  await failExtraction(db, (await claimVersion(db, next.id))!, 'boom');
  expect((await listDocuments(db))[0]).toMatchObject({ version: { number: 2, status: 'failed' }, ...stillV1 });
  expect((await loadDocument(db, documentId)).reviewableVersion).toBe(1);
  const gap = await db.extractedValue.findFirstOrThrow({ where: { field: 'b' } });
  await reviewValue(db, gap.id, { action: 'approved' });
});

it('shows each value of a re-extracted version beside what it was before', async () => {
  await db.$executeRaw`TRUNCATE "Document", "DocumentVersion", "ExtractionAttempt", "ExtractedValue", "Review" CASCADE`;
  const { documentId, version } = await createDocument(db, { type: 'invoice', title: 'history', pdf });
  const extract = async (versionId: string, total: string) =>
    commitExtraction(db, (await claimVersion(db, versionId))!, {
      parsedText: `Total ${total}`,
      fields: [{ field: 'total', type: 'money' }],
      rows: [{ field: 'total', value: total, evidence: `Total ${total}`, gapReason: null }],
    });
  await extract(version.id, '10');
  const first = await db.extractedValue.findFirstOrThrow();
  await reviewValue(db, first.id, { action: 'corrected', correctedValue: '11', note: 'misread' });
  await extract((await addVersion(db, documentId, pdf)).id, '12');

  const current = await loadDocument(db, documentId);

  expect(current.versions).toEqual([
    { number: 2, status: 'extracted' },
    { number: 1, status: 'extracted' },
  ]);
  expect(current.values[0]).toMatchObject({
    value: '12',
    reviewState: 'pending',
    previous: {
      version: 1,
      value: '10',
      evidence: 'Total 10',
      effectiveValue: '11',
      reviewState: 'corrected',
      review: { action: 'corrected', correctedValue: '11', note: 'misread' },
    },
  });
  expect((await loadDocument(db, documentId, 1)).values[0].previous).toBeNull();
});

