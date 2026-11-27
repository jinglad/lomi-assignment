import { countStates, effectiveValue, reviewState } from '@lomi/core';
import type { Prisma, PrismaClient } from '@lomi/db';
import type { DocumentSummary, DocumentView, ValueView } from '@lomi/shared';
import { NotFoundException } from '@nestjs/common';

const withLatestReview = { reviews: { orderBy: { id: 'desc' }, take: 1 } } satisfies Prisma.ExtractedValueInclude;
type ValueWithReview = Prisma.ExtractedValueGetPayload<{ include: typeof withLatestReview }>;

function toValueView({ id, field, value, evidence, gapReason, reviews }: ValueWithReview): ValueView {
  const [latest] = reviews;
  return {
    id,
    field,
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

export async function loadValue(db: PrismaClient, id: string) {
  return toValueView(await db.extractedValue.findUniqueOrThrow({ where: { id }, include: withLatestReview }));
}

/** Newest documents first, each with its current version and how far its review has got. */
export async function listDocuments(db: PrismaClient): Promise<DocumentSummary[]> {
  const documents = await db.document.findMany({
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    select: {
      id: true,
      type: true,
      title: true,
      versions: {
        orderBy: { versionNumber: 'desc' },
        take: 1,
        select: { versionNumber: true, status: true, error: true, values: { select: withLatestReview } },
      },
    },
  });
  return documents.map(({ id, type, title, versions: [current] }) => ({
    id,
    type,
    title,
    version: { number: current.versionNumber, status: current.status, error: current.error },
    progress: countStates(current.values.map((value) => reviewState(value.reviews[0]))),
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
        orderBy: { versionNumber: 'desc' },
        select: { id: true, versionNumber: true, status: true, error: true },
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
    include: withLatestReview,
    orderBy: { field: 'asc' },
  });
  return {
    id: document.id,
    type: document.type,
    title: document.title,
    latestVersion: latest.versionNumber,
    version: { number: version.versionNumber, status: version.status, error: version.error },
    values: values.map(toValueView),
  };
}
