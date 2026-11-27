import { z } from 'zod';

export const EXTRACTION_QUEUE = 'extraction';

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

/** Shape of fixtures/expected-fields.json. */
export const expectedFieldsSchema = z.record(
  documentType,
  z.array(z.object({ field: z.string(), type: z.enum(['string', 'date', 'money', 'number', 'percent']) })),
);
export type ExpectedFields = z.infer<typeof expectedFieldsSchema>;
export type ExpectedField = ExpectedFields[DocumentType][number];

/** Body of POST /values/:id/review. */
export const reviewRequest = z.discriminatedUnion('action', [
  z.object({ action: z.literal('approve'), note: z.string().max(2000).optional() }),
  z.object({
    action: z.literal('correct'),
    value: z.string().trim().min(1).max(2000),
    note: z.string().max(2000).optional(),
  }),
]);
export type ReviewRequest = z.infer<typeof reviewRequest>;

export type VersionStatus = 'queued' | 'extracting' | 'extracted' | 'failed' | 'superseded';
export type ReviewState = 'pending' | 'approved' | 'corrected' | 'carried_over';

export type ValueView = {
  id: string;
  field: string;
  value: string | null;
  evidence: string | null;
  gapReason: string | null;
  effectiveValue: string | null;
  reviewState: ReviewState;
  review: { action: 'approved' | 'corrected'; correctedValue: string | null; note: string | null } | null;
};

export type DocumentView = {
  id: string;
  type: DocumentType;
  title: string;
  latestVersion: number;
  version: { number: number; status: VersionStatus; error: string | null };
  values: ValueView[];
};

export type Progress = {
  version: number;
  status: VersionStatus;
  total: number;
  pending: number;
  approved: number;
  corrected: number;
  carriedOver: number;
};

export type ReviewCounts = Omit<Progress, 'version' | 'status'>;

/** One row of GET /documents; progress is that of the current (latest) version. */
export type DocumentSummary = Pick<DocumentView, 'id' | 'type' | 'title' | 'version'> & { progress: ReviewCounts };

export type Health = { db: boolean; redis: boolean };
