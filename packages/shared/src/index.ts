import { z } from 'zod';

export const EXTRACTION_QUEUE = 'extraction';
export const EXTRACTION_JOB = 'extract';

/**
 * jobId = versionId makes re-adding a version that is already queued a no-op.
 * The remove flags matter: while a job with that id exists, even a finished one, BullMQ ignores `add`.
 */
export const jobOptions = (versionId: string) => ({
  jobId: versionId,
  removeOnComplete: true,
  removeOnFail: true,
});

export const documentType = z.enum(['invoice', 'lease', 'market_report']);
export type DocumentType = z.infer<typeof documentType>;

/** Shape of fixtures/documents.json. */
export const manifestSchema = z.array(
  z.object({
    id: z.string(),
    type: documentType,
    title: z.string(),
    versions: z.array(z.object({ version: z.number().int(), file: z.string() })),
  }),
);
export type Manifest = z.infer<typeof manifestSchema>;

/** The value types used in fixtures/expected-fields.json. */
export const FieldType = {
  Text: 'string',
  Date: 'date',
  Money: 'money',
  Number: 'number',
  Percent: 'percent',
} as const;

/** Shape of fixtures/expected-fields.json. */
export const expectedFieldsSchema = z.record(
  documentType,
  z.array(z.object({ field: z.string(), type: z.enum(FieldType) })),
);
export type ExpectedFields = z.infer<typeof expectedFieldsSchema>;
export type ExpectedField = ExpectedFields[DocumentType][number];

// Named values instead of bare strings. `as const` objects rather than TS `enum`, so the plain
// strings that come from Prisma and from JSON are still assignable without casts.
export const VersionStatus = {
  Queued: 'queued',
  Extracting: 'extracting',
  Extracted: 'extracted',
  Failed: 'failed',
  Superseded: 'superseded',
} as const;
export type VersionStatus = (typeof VersionStatus)[keyof typeof VersionStatus];

/** Where a value's review stands. Derived from its latest review, never stored. */
export const ReviewState = {
  Pending: 'pending',
  Approved: 'approved',
  Corrected: 'corrected',
  CarriedOver: 'carried_over',
} as const;
export type ReviewState = (typeof ReviewState)[keyof typeof ReviewState];

/** What a stored review says. */
export const ReviewAction = { Approved: 'approved', Corrected: 'corrected' } as const;
export type ReviewAction = (typeof ReviewAction)[keyof typeof ReviewAction];

/** What a reviewer asks for in a request. */
export const ReviewRequestAction = { Approve: 'approve', Correct: 'correct' } as const;

/** Longest corrected value or note. */
export const MAX_REVIEW_TEXT = 2000;

/** Why the model stopped; only `EndTurn` is a complete answer. */
export const StopReason = { Refusal: 'refusal', MaxTokens: 'max_tokens', EndTurn: 'end_turn' } as const;

/** What the worker did with a job. */
export const ExtractionOutcome = {
  Skipped: 'skipped',
  Extracted: 'extracted',
  Failed: 'failed',
  Discarded: 'discarded',
} as const;
export type ExtractionOutcome = (typeof ExtractionOutcome)[keyof typeof ExtractionOutcome];

/** Body of POST /values/:id/review. */
export const reviewRequest = z.discriminatedUnion('action', [
  z.object({ action: z.literal(ReviewRequestAction.Approve), note: z.string().max(MAX_REVIEW_TEXT).optional() }),
  z.object({
    action: z.literal(ReviewRequestAction.Correct),
    value: z.string().trim().min(1).max(MAX_REVIEW_TEXT),
    note: z.string().max(MAX_REVIEW_TEXT).optional(),
  }),
]);
export type ReviewRequest = z.infer<typeof reviewRequest>;

/** What was read for one field of one version, and where its review stands. */
export type ValueSummary = {
  value: string | null;
  evidence: string | null;
  gapReason: string | null;
  effectiveValue: string | null;
  reviewState: ReviewState;
  review: { action: ReviewAction; correctedValue: string | null; note: string | null } | null;
};

export type ValueView = ValueSummary & {
  id: string;
  field: string;
  /** The same field in the latest extracted version before this one. */
  previous: (ValueSummary & { version: number }) | null;
};

export type VersionInfo = {
  number: number;
  status: VersionStatus;
  error: string | null;
  /** When the latest extraction attempt started (ISO). */
  claimedAt: string | null;
};

export type DocumentView = {
  id: string;
  type: DocumentType;
  title: string;
  latestVersion: number;
  /** The only version whose values accept reviews; null if none has been extracted. */
  reviewableVersion: number | null;
  version: VersionInfo;
  /** Every version, newest first. */
  versions: { number: number; status: VersionStatus }[];
  values: ValueView[];
};

export type Progress = {
  /** The current (latest) version and its status. */
  version: number;
  status: VersionStatus;
  /** The version the counts below describe: the one a reviewer can act on. */
  reviewableVersion: number | null;
  total: number;
  pending: number;
  approved: number;
  corrected: number;
  carriedOver: number;
};

export type ReviewCounts = Omit<Progress, 'version' | 'status' | 'reviewableVersion'>;

/** One row of GET /documents: the current version, and progress on the reviewable one. */
export type DocumentSummary = Pick<DocumentView, 'id' | 'type' | 'title' | 'version' | 'reviewableVersion'> & {
  progress: ReviewCounts;
};

export type Health = { db: boolean; redis: boolean };
