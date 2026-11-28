// Integration tests: need a migrated scratch database in DATABASE_URL (see scripts/test-integration.sh).
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  addVersion,
  claimVersion,
  commitExtraction,
  ConflictError,
  createDocument,
  failExtraction,
  recoverStale,
  retryDocument,
  reviewValue,
  DEFAULT_STALE_AFTER_MS,
  saveParsedText,
} from '../src/lifecycle.js';

const db = new PrismaClient();
const pdf = new Uint8Array([1]);
const fields = [
  { field: 'invoice_number', type: 'string' },
  { field: 'due_date', type: 'date' },
] as const;
const extraction = (values = rows, parsedText = 'Invoice Number: INV-1') => ({ parsedText, fields, rows: values });
const rows = [
  { field: 'invoice_number', value: 'INV-1', evidence: 'Invoice Number: INV-1', gapReason: null },
  { field: 'due_date', value: null, evidence: null, gapReason: 'not found in the document' },
];

beforeEach(async () => {
  await db.$executeRaw`TRUNCATE "Document", "DocumentVersion", "ExtractionAttempt", "ExtractedValue", "Review" CASCADE`;
});
afterAll(() => db.$disconnect());

const newDocument = () => createDocument(db, { type: 'invoice', title: 'itest', pdf });
const versionOf = (id: string) => db.documentVersion.findUniqueOrThrow({ where: { id } });
const valuesOf = (versionId: string) => db.extractedValue.findMany({ where: { versionId } });
/** Pretend the claim is older than the stale threshold. */
const age = (id: string) =>
  db.documentVersion.update({ where: { id }, data: { claimedAt: new Date(Date.now() - DEFAULT_STALE_AFTER_MS - 1000) } });

describe('claim and commit', () => {
  it('lets only one worker claim a queued version, and records the attempt', async () => {
    const { version } = await newDocument();
    const claims = await Promise.all([claimVersion(db, version.id), claimVersion(db, version.id)]);

    expect(claims.filter(Boolean)).toHaveLength(1);
    expect(await versionOf(version.id)).toMatchObject({ status: 'extracting', attempts: 1 });
    expect(await db.extractionAttempt.count({ where: { versionId: version.id } })).toBe(1);
  });

  it('writes values once, however often the same claim commits', async () => {
    const { version } = await newDocument();
    const claim = (await claimVersion(db, version.id))!;

    expect(await commitExtraction(db, claim, extraction())).toBe(true);
    expect(await commitExtraction(db, claim, extraction())).toBe(false);
    expect(await claimVersion(db, version.id)).toBeNull();
    expect(await valuesOf(version.id)).toHaveLength(2);
  });

  it('fences a slow worker whose claim was taken over', async () => {
    const { version } = await newDocument();
    const slow = (await claimVersion(db, version.id))!;
    await age(version.id);
    await recoverStale(db);
    const current = (await claimVersion(db, version.id))!;

    expect(current.attempt).toBe(2);
    expect(await commitExtraction(db, slow, extraction())).toBe(false);
    expect(await failExtraction(db, slow, 'late failure')).toBe(false);
    expect(await valuesOf(version.id)).toHaveLength(0);
    expect(await versionOf(version.id)).toMatchObject({ status: 'extracting', error: null });
    expect(await commitExtraction(db, current, extraction())).toBe(true);
  });
});

describe('recovery and retry', () => {
  it('leaves a fresh claim alone', async () => {
    const { version } = await newDocument();
    await claimVersion(db, version.id);

    expect(await recoverStale(db)).toEqual([]);
    expect((await versionOf(version.id)).status).toBe('extracting');
  });

  it('uses the stale window it is given', async () => {
    const { version } = await newDocument();
    await claimVersion(db, version.id);
    await db.documentVersion.update({ where: { id: version.id }, data: { claimedAt: new Date(Date.now() - 20_000) } });

    expect(await recoverStale(db)).toEqual([]);
    expect(await recoverStale(db, 15_000)).toEqual([{ id: version.id, status: 'queued' }]);
  });

  it('requeues a crashed run twice, fails it the third time, and retry grants three more', async () => {
    const { documentId, version } = await newDocument();
    const outcomes = [];
    for (let run = 0; run < 3; run++) {
      await claimVersion(db, version.id);
      await age(version.id);
      outcomes.push((await recoverStale(db))[0].status);
    }

    expect(outcomes).toEqual(['queued', 'queued', 'failed']);
    expect((await versionOf(version.id)).error).toBe('worker stopped before finishing (3 attempts)');

    await retryDocument(db, documentId);
    expect(await versionOf(version.id)).toMatchObject({
      status: 'queued',
      attempts: 3,
      maxAttempts: 6,
      error: null,
    });
    await expect(retryDocument(db, documentId)).rejects.toThrow(ConflictError);
  });
});

describe('a new version', () => {
  it('supersedes an in-flight extraction, whose result is then discarded', async () => {
    const { documentId, version } = await newDocument();
    const claim = (await claimVersion(db, version.id))!;
    const next = await addVersion(db, documentId, pdf);

    expect(next).toMatchObject({ versionNumber: 2, status: 'queued' });
    expect(await saveParsedText(db, claim, 'text')).toBe(false);
    expect(await commitExtraction(db, claim, extraction())).toBe(false);
    expect(await failExtraction(db, claim, 'late failure')).toBe(false);
    expect((await versionOf(version.id)).status).toBe('superseded');
    expect(await valuesOf(version.id)).toHaveLength(0);
  });

  it('gets distinct numbers when two arrive at once, leaving one of them queued', async () => {
    const { documentId } = await newDocument();
    await Promise.all([addVersion(db, documentId, pdf), addVersion(db, documentId, pdf)]);
    const versions = await db.documentVersion.findMany({ where: { documentId }, orderBy: { versionNumber: 'asc' } });

    expect(versions.map((v) => [v.versionNumber, v.status])).toEqual([
      [1, 'superseded'],
      [2, 'superseded'],
      [3, 'queued'],
    ]);
  });
});

describe('review', () => {
  it('is allowed only on the latest extracted version', async () => {
    const { documentId, version } = await newDocument();
    await commitExtraction(db, (await claimVersion(db, version.id))!, extraction());
    const [value] = await valuesOf(version.id);
    const next = await addVersion(db, documentId, pdf);

    // v2 is still queued, so v1 remains the one to review.
    await reviewValue(db, value.id, { action: 'approved' });
    await commitExtraction(db, (await claimVersion(db, next.id))!, extraction());

    await expect(reviewValue(db, value.id, { action: 'approved' })).rejects.toThrow(ConflictError);
    // The refused review was not added to v1. (v2 holds its own carried copy.)
    expect(await db.review.count({ where: { valueId: value.id } })).toBe(1);
  });
});

describe('carry-over at commit', () => {
  it('compares with the latest extracted version, skipping a superseded one', async () => {
    const { documentId, version } = await newDocument();
    await commitExtraction(db, (await claimVersion(db, version.id))!, extraction());
    const reviewed = await db.extractedValue.findFirstOrThrow({ where: { field: 'invoice_number' } });
    const review = await reviewValue(db, reviewed.id, { action: 'corrected', correctedValue: 'INV-001' });

    const abandoned = await addVersion(db, documentId, pdf);
    const latest = await addVersion(db, documentId, pdf);
    expect(await claimVersion(db, abandoned.id)).toBeNull();
    await commitExtraction(db, (await claimVersion(db, latest.id))!, extraction());

    const carried = await db.extractedValue.findFirstOrThrow({
      where: { versionId: latest.id, field: 'invoice_number' },
      include: { reviews: true },
    });
    expect(carried.previousValueId).toBe(reviewed.id);
    expect(carried.reviews).toMatchObject([
      { action: 'corrected', correctedValue: 'INV-001', carriedFromReviewId: review.id },
    ]);
    // The old version and its review are untouched.
    expect(await db.review.count({ where: { valueId: reviewed.id } })).toBe(1);
  });

  it('sends a field back when words are added to the line that was quoted', async () => {
    const { documentId, version } = await newDocument();
    await commitExtraction(db, (await claimVersion(db, version.id))!, extraction());
    const reviewed = await db.extractedValue.findFirstOrThrow({ where: { field: 'invoice_number' } });
    await reviewValue(db, reviewed.id, { action: 'approved' });

    const next = await addVersion(db, documentId, pdf);
    await commitExtraction(db, (await claimVersion(db, next.id))!, extraction(rows, 'Invoice Number: INV-1 (void)'));

    const value = await db.extractedValue.findFirstOrThrow({
      where: { versionId: next.id, field: 'invoice_number' },
      include: { reviews: true },
    });
    expect(value.reviews).toEqual([]);
  });
});

