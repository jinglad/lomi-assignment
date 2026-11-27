// Integration tests: need a migrated scratch database in DATABASE_URL (see scripts/test-integration.sh).
import { addVersion, claimVersion, commitExtraction, createDocument, PrismaClient, reviewValue } from '@lomi/db';
import { afterAll, expect, it } from 'vitest';
import { listDocuments } from '../src/document-view.js';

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
      version: { number: 1, status: 'extracted', error: null },
      progress: { total: 2, pending: 1, approved: 1, corrected: 0, carriedOver: 0 },
    },
  ]);

  await addVersion(db, documentId, pdf);
  expect((await listDocuments(db))[0]).toMatchObject({
    version: { number: 2, status: 'queued' },
    progress: { total: 0, pending: 0 },
  });
});
