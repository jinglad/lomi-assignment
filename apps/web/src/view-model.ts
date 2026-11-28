// Ordering and wording for the two pages. No React here, so it can be tested directly.
import {
  ReviewAction,
  ReviewState,
  VersionStatus,
  type DocumentSummary,
  type ValueSummary,
  type ValueView,
} from '@lomi/shared';

export const isInProgress = (status: VersionStatus) => status === VersionStatus.Queued || status === VersionStatus.Extracting;

const MS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;
const CLOCK_DIGITS = 2;

/** List order: values to review, then failures, then work in progress, then finished documents. */
const Attention = { NeedsReview: 0, Failed: 1, InProgress: 2, Done: 3 } as const;

const attentionRank = ({ version, progress }: DocumentSummary) => {
  if (progress.pending > 0) return Attention.NeedsReview;
  if (version.status === VersionStatus.Failed) return Attention.Failed;
  return isInProgress(version.status) ? Attention.InProgress : Attention.Done;
};

export const byAttention = (documents: DocumentSummary[]) =>
  [...documents].sort((a, b) => attentionRank(a) - attentionRank(b));

export function attentionHeadline(documents: DocumentSummary[]) {
  const toReview = documents.filter((each) => each.progress.pending > 0).length;
  const failed = documents.filter((each) => each.version.status === VersionStatus.Failed).length;
  const parts = [
    toReview > 0 && `${toReview} ${toReview === 1 ? 'document needs' : 'documents need'} review.`,
    failed > 0 && `${failed} failed.`,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(' ') : 'Nothing needs your attention.';
}

export function confirmNewVersion(fileName: string, { title, version }: DocumentSummary) {
  const question = `Upload "${fileName}" as version ${version.number + 1} of ${title}?`;
  return isInProgress(version.status)
    ? `${question}\n\nVersion ${version.number} is still being extracted and will be superseded.`
    : question;
}

export const pendingFirst = <T extends Pick<ValueView, 'reviewState'>>(values: T[]) =>
  [...values].sort((a, b) => Number(b.reviewState === ReviewState.Pending) - Number(a.reviewState === ReviewState.Pending));

export function describeReview({ value, review, reviewState }: ValueSummary) {
  if (!review) return 'Not reviewed';
  const said =
    review.action === ReviewAction.Corrected
      ? `Corrected to ${review.correctedValue}`
      : value === null
        ? 'Confirmed missing'
        : 'Approved';
  return reviewState === ReviewState.CarriedOver ? `${said}, carried over` : said;
}

export function elapsed(since: string, now: number) {
  const seconds = Math.max(0, Math.floor((now - Date.parse(since)) / MS_PER_SECOND));
  if (seconds < SECONDS_PER_MINUTE) return `${seconds}s`;
  const rest = String(seconds % SECONDS_PER_MINUTE).padStart(CLOCK_DIGITS, '0');
  return `${Math.floor(seconds / SECONDS_PER_MINUTE)}m ${rest}s`;
}

export function fieldLabel(field: string) {
  const words = field.replaceAll('_', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}
