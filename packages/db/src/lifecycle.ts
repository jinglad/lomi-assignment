// Every status change of a document version happens in this file, and each one is guarded.
import { planCarryOver, reviewableVersion, type ValueRow } from '@lomi/core';
import { VersionStatus, type ExpectedField, type ReviewAction } from '@lomi/shared';
import { Prisma, type DocumentType, type PrismaClient } from '@prisma/client';

export const DEFAULT_STALE_AFTER_MS = 120_000; // two minutes
const ATTEMPTS_PER_RETRY = 3;

export class NotFoundError extends Error {}
export class ConflictError extends Error {}

export type Claim = {
  versionId: string;
  documentId: string;
  versionNumber: number;
  attempt: number;
  type: DocumentType;
  pdf: Uint8Array;
};

const versionSummary = { id: true, versionNumber: true, status: true } as const;

/** Serialises everything that changes a document's versions or reviews. */
async function lockDocument(tx: Prisma.TransactionClient, documentId: string) {
  const rows = await tx.$queryRaw<unknown[]>`SELECT 1 FROM "Document" WHERE id = ${documentId} FOR UPDATE`;
  if (rows.length === 0) throw new NotFoundError(`document ${documentId} not found`);
}

const latestVersion = (tx: Prisma.TransactionClient, documentId: string) =>
  tx.documentVersion.findFirstOrThrow({
    where: { documentId },
    orderBy: { versionNumber: Prisma.SortOrder.desc },
    select: { ...versionSummary, attempts: true },
  });

export async function createDocument(
  db: PrismaClient,
  input: { type: DocumentType; title: string; pdf: Uint8Array<ArrayBuffer> },
) {
  const { type, title, pdf } = input;
  const document = await db.document.create({
    data: { type, title, versions: { create: { versionNumber: 1, pdf } } },
    select: { id: true, versions: { select: versionSummary } },
  });
  return { documentId: document.id, version: document.versions[0] };
}

/** A new version supersedes whatever was still waiting or running. Nothing is deleted. */
export function addVersion(db: PrismaClient, documentId: string, pdf: Uint8Array<ArrayBuffer>) {
  return db.$transaction(async (tx) => {
    await lockDocument(tx, documentId);
    const latest = await latestVersion(tx, documentId);
    await tx.documentVersion.updateMany({
      where: { documentId, status: { in: [VersionStatus.Queued, VersionStatus.Extracting] } },
      data: { status: VersionStatus.Superseded },
    });
    return tx.documentVersion.create({
      data: { documentId, versionNumber: latest.versionNumber + 1, pdf },
      select: versionSummary,
    });
  });
}

export function retryDocument(db: PrismaClient, documentId: string) {
  return db.$transaction(async (tx) => {
    await lockDocument(tx, documentId);
    const latest = await latestVersion(tx, documentId);
    if (latest.status !== VersionStatus.Failed) {
      throw new ConflictError(`version ${latest.versionNumber} is ${latest.status}; only a failed one can be retried`);
    }
    return tx.documentVersion.update({
      where: { id: latest.id },
      data: { status: VersionStatus.Queued, error: null, maxAttempts: latest.attempts + ATTEMPTS_PER_RETRY },
      select: versionSummary,
    });
  });
}

/** queued -> extracting. Returns null if there is nothing to do (done, superseded, or someone else has it). */
export function claimVersion(db: PrismaClient, versionId: string): Promise<Claim | null> {
  return db.$transaction(async (tx) => {
    const { count } = await tx.documentVersion.updateMany({
      where: { id: versionId, status: VersionStatus.Queued },
      data: { status: VersionStatus.Extracting, claimedAt: new Date(), attempts: { increment: 1 } },
    });
    if (count === 0) return null;
    const version = await tx.documentVersion.findUniqueOrThrow({
      where: { id: versionId },
      select: {
        documentId: true,
        versionNumber: true,
        attempts: true,
        pdf: true,
        document: { select: { type: true } },
      },
    });
    await tx.extractionAttempt.create({ data: { versionId, attempt: version.attempts } });
    return {
      versionId,
      documentId: version.documentId,
      versionNumber: version.versionNumber,
      attempt: version.attempts,
      type: version.document.type,
      pdf: version.pdf,
    };
  });
}

/** The debugging record of one claim. Not fenced: it is kept even when the result is thrown away. */
export function recordAttempt(
  db: PrismaClient,
  { versionId, attempt }: Claim,
  data: Pick<Prisma.ExtractionAttemptUpdateInput, 'prompt' | 'rawResponse' | 'error' | 'finishedAt'>,
) {
  return db.extractionAttempt.update({ where: { versionId_attempt: { versionId, attempt } }, data });
}

/** The fence: only the claim that is still current may finish a version. */
const stillOurs = ({ versionId, attempt }: Claim) =>
  ({ id: versionId, status: VersionStatus.Extracting, attempts: attempt }) as const;

/**
 * Stores this version's text while the claim is still current. False means superseded or taken over:
 * the worker calls this last thing before the LLM, so it never pays for a result it would discard.
 */
export async function saveParsedText(db: PrismaClient, claim: Claim, parsedText: string) {
  const { count } = await db.documentVersion.updateMany({ where: stillOurs(claim), data: { parsedText } });
  return count === 1;
}

/** Text and fields of the latest *extracted* version before this one, which need not be N-1. */
async function previousReading(tx: Prisma.TransactionClient, { documentId, versionNumber }: Claim) {
  const previous = await tx.documentVersion.findFirst({
    where: { documentId, status: VersionStatus.Extracted, versionNumber: { lt: versionNumber } },
    orderBy: { versionNumber: Prisma.SortOrder.desc },
    select: { parsedText: true, values: { include: { reviews: { orderBy: { id: Prisma.SortOrder.desc }, take: 1 } } } },
  });
  return {
    text: previous?.parsedText ?? '',
    values: (previous?.values ?? []).map(({ reviews, ...value }) => ({ ...value, review: reviews[0] })),
  };
}

/**
 * extracting -> extracted: values, carried reviews and status in one transaction. The document lock
 * means a review saved on the previous version is either seen here or refused afterwards.
 * False if the claim was superseded or taken over.
 */
export function commitExtraction(
  db: PrismaClient,
  claim: Claim,
  { parsedText, fields, rows }: { parsedText: string; fields: readonly ExpectedField[]; rows: ValueRow[] },
) {
  return db.$transaction(async (tx) => {
    await lockDocument(tx, claim.documentId);
    const { count } = await tx.documentVersion.updateMany({
      where: stillOurs(claim),
      data: { status: VersionStatus.Extracted, parsedText, error: null },
    });
    if (count === 0) return false;
    const previous = await previousReading(tx, claim);
    const planned = planCarryOver(fields, rows, previous.values, parsedText, previous.text);
    for (const { carried, ...value } of planned) {
      await tx.extractedValue.create({
        data: { ...value, versionId: claim.versionId, reviews: carried ? { create: carried } : undefined },
      });
    }
    return true;
  });
}

/** extracting -> failed. */
export async function failExtraction(db: PrismaClient, claim: Claim, error: string) {
  const { count } = await db.documentVersion.updateMany({
    where: stillOurs(claim),
    data: { status: VersionStatus.Failed, error },
  });
  return count === 1;
}

/** Runs whose worker died: back to queued, or failed once the attempt budget is spent. */
export async function recoverStale(db: PrismaClient, staleAfterMs = DEFAULT_STALE_AFTER_MS) {
  const now = new Date();
  const stale = await db.documentVersion.findMany({
    where: { status: VersionStatus.Extracting, claimedAt: { lt: new Date(now.getTime() - staleAfterMs) } },
    select: { id: true, attempts: true, maxAttempts: true },
  });
  const error = 'worker stopped before finishing';
  const recovered: { id: string; status: VersionStatus }[] = [];
  for (const { id, attempts, maxAttempts } of stale) {
    const status = attempts >= maxAttempts ? VersionStatus.Failed : VersionStatus.Queued;
    const changed = await db.$transaction(async (tx) => {
      const { count } = await tx.documentVersion.updateMany({
        where: { id, status: VersionStatus.Extracting, attempts },
        data: { status, error: status === VersionStatus.Failed ? `${error} (${attempts} attempts)` : null },
      });
      if (count === 0) return false;
      await tx.extractionAttempt.updateMany({
        where: { versionId: id, attempt: attempts, finishedAt: null },
        data: { error, finishedAt: now },
      });
      return true;
    });
    if (changed) recovered.push({ id, status });
  }
  return recovered;
}

export async function queuedVersionIds(db: PrismaClient) {
  const queued = await db.documentVersion.findMany({
    where: { status: VersionStatus.Queued },
    select: { id: true },
    orderBy: { createdAt: Prisma.SortOrder.asc },
  });
  return queued.map(({ id }) => id);
}

/** Appends a review. Only values of the reviewable version (see `reviewableVersion`) are accepted. */
export function reviewValue(
  db: PrismaClient,
  valueId: string,
  review: { action: ReviewAction; correctedValue?: string; note?: string },
) {
  return db.$transaction(async (tx) => {
    const value = await tx.extractedValue.findUnique({
      where: { id: valueId },
      select: { versionId: true, version: { select: { documentId: true } } },
    });
    if (!value) throw new NotFoundError(`value ${valueId} not found`);
    const { documentId } = value.version;
    await lockDocument(tx, documentId);
    const versions = await tx.documentVersion.findMany({ where: { documentId }, select: versionSummary });
    // The value exists, so at least its own version was extracted.
    const reviewable = reviewableVersion(versions)!;
    if (reviewable.id !== value.versionId) {
      throw new ConflictError(`only version ${reviewable.versionNumber} can be reviewed now`);
    }
    return tx.review.create({ data: { valueId, ...review } });
  });
}
