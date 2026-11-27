import { VersionStatus, type ReviewCounts, type ReviewState } from '@lomi/shared';

type LatestReview = {
  action: 'approved' | 'corrected';
  correctedValue: string | null;
  carriedFromReviewId: number | null;
};

/**
 * The one rule for what can be reviewed: the latest version that was actually extracted, even while
 * a newer one is queued, running or failed. The API enforces it and tells the UI the answer.
 */
export function reviewableVersion<T extends { versionNumber: number; status: VersionStatus }>(
  versions: readonly T[],
): T | undefined {
  return versions
    .filter((version) => version.status === VersionStatus.Extracted)
    .sort((a, b) => b.versionNumber - a.versionNumber)[0];
}

export function reviewState(latest: LatestReview | undefined): ReviewState {
  if (!latest) return 'pending';
  return latest.carriedFromReviewId === null ? latest.action : 'carried_over';
}

export function effectiveValue(extracted: string | null, latest: LatestReview | undefined) {
  return latest?.correctedValue ?? extracted;
}

export function countStates(states: ReviewState[]): ReviewCounts {
  const count = (state: ReviewState) => states.filter((candidate) => candidate === state).length;
  return {
    total: states.length,
    pending: count('pending'),
    approved: count('approved'),
    corrected: count('corrected'),
    carriedOver: count('carried_over'),
  };
}
