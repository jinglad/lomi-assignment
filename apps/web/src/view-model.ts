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

/** Values to review come first, then failures, then work in progress, then finished documents. */
const attentionRank = ({ version, progress }: DocumentSummary) => {
  if (progress.pending > 0) return 0;
  if (version.status === VersionStatus.Failed) return 1;
  return isInProgress(version.status) ? 2 : 3;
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
  const seconds = Math.max(0, Math.floor((now - Date.parse(since)) / 1000));
  if (seconds < 60) return `${seconds}s`;
  return `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, '0')}s`;
}

export function fieldLabel(field: string) {
  const words = field.replaceAll('_', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}
