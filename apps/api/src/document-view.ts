import { countStates, effectiveValue, reviewableVersion, reviewState } from '@lomi/core';
import { Prisma, type PrismaClient } from '@lomi/db';
import type { DocumentSummary, DocumentView, ValueSummary, ValueView, VersionInfo } from '@lomi/shared';
import { NotFoundException } from '@nestjs/common';

const withLatestReview = { reviews: { orderBy: { id: Prisma.SortOrder.desc }, take: 1 } } satisfies Prisma.ExtractedValueInclude;
const withHistory = {
  ...withLatestReview,
  previousValue: { include: { ...withLatestReview, version: { select: { versionNumber: true } } } },
} satisfies Prisma.ExtractedValueInclude;
type ValueWithReview = Prisma.ExtractedValueGetPayload<{ include: typeof withLatestReview }>;
type ValueWithHistory = Prisma.ExtractedValueGetPayload<{ include: typeof withHistory }>;

const versionColumns = { versionNumber: true, status: true, error: true, claimedAt: true } as const;
const toVersionInfo = (version: Prisma.DocumentVersionGetPayload<{ select: typeof versionColumns }>): VersionInfo => ({
  number: version.versionNumber,
  status: version.status,
  error: version.error,
  claimedAt: version.claimedAt?.toISOString() ?? null,
});

function summarize({ value, evidence, gapReason, reviews: [latest] }: ValueWithReview): ValueSummary {
  return {
    value,
    evidence,
    gapReason,
    effectiveValue: effectiveValue(value, latest),
    reviewState: reviewState(latest),
    review: latest
      ? { action: latest.action, correctedValue: latest.correctedValue, note: latest.note }
      : null,
  };
}

function toValueView(row: ValueWithHistory): ValueView {
  const before = row.previousValue;
  return {
    id: row.id,
    field: row.field,
    ...summarize(row),
    previous: before ? { version: before.version.versionNumber, ...summarize(before) } : null,
  };
}

export async function loadValue(db: PrismaClient, id: string) {
  return toValueView(await db.extractedValue.findUniqueOrThrow({ where: { id }, include: withHistory }));
}

/** Newest documents first, each with its current version and the progress of its reviewable one. */
export async function listDocuments(db: PrismaClient): Promise<DocumentSummary[]> {
  const documents = await db.document.findMany({
    orderBy: [{ createdAt: Prisma.SortOrder.desc }, { id: Prisma.SortOrder.asc }],
    select: {
      id: true,
      type: true,
      title: true,
      versions: { orderBy: { versionNumber: Prisma.SortOrder.desc }, select: { id: true, ...versionColumns } },
    },
  });
  const rows = documents.map((document) => ({ ...document, reviewable: reviewableVersion(document.versions) }));
  const values = await db.extractedValue.findMany({
    where: { versionId: { in: rows.flatMap(({ reviewable }) => reviewable?.id ?? []) } },
    include: withLatestReview,
  });
  return rows.map(({ id, type, title, versions: [current], reviewable }) => ({
    id,
    type,
    title,
    version: toVersionInfo(current),
    reviewableVersion: reviewable?.versionNumber ?? null,
    progress: countStates(
      values.filter((value) => value.versionId === reviewable?.id).map((value) => reviewState(value.reviews[0])),
    ),
  }));
}

/** The latest version unless a number is given; earlier ones stay readable. */
export async function loadDocument(db: PrismaClient, id: string, number?: number): Promise<DocumentView> {
  const document = await db.document.findUnique({
    where: { id },
    select: {
      id: true,
      type: true,
      title: true,
      versions: {
        orderBy: { versionNumber: Prisma.SortOrder.desc },
        select: { id: true, ...versionColumns },
      },
    },
  });
  if (!document) throw new NotFoundException(`document ${id} not found`);
  const latest = document.versions[0];
  const version =
    number === undefined ? latest : document.versions.find((candidate) => candidate.versionNumber === number);
  if (!version) throw new NotFoundException(`document ${id} has no version ${number}`);
  // Only extracted versions have values, and they keep them when newer versions arrive.
  const values = await db.extractedValue.findMany({
    where: { versionId: version.id },
    include: withHistory,
    orderBy: { field: Prisma.SortOrder.asc },
  });
  return {
    id: document.id,
    type: document.type,
    title: document.title,
    latestVersion: latest.versionNumber,
    reviewableVersion: reviewableVersion(document.versions)?.versionNumber ?? null,
    version: toVersionInfo(version),
    versions: document.versions.map((each) => ({ number: each.versionNumber, status: each.status })),
    values: values.map(toValueView),
  };
}
