import { ReviewState, VersionStatus, type ReviewAction, type ReviewCounts } from '@lomi/shared';

type LatestReview = {
  action: ReviewAction;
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
  if (!latest) return ReviewState.Pending;
  return latest.carriedFromReviewId === null ? latest.action : ReviewState.CarriedOver;
}

export function effectiveValue(extracted: string | null, latest: LatestReview | undefined) {
  return latest?.correctedValue ?? extracted;
}

export function countStates(states: ReviewState[]): ReviewCounts {
  const count = (state: ReviewState) => states.filter((candidate) => candidate === state).length;
  return {
    total: states.length,
    pending: count(ReviewState.Pending),
    approved: count(ReviewState.Approved),
    corrected: count(ReviewState.Corrected),
    carriedOver: count(ReviewState.CarriedOver),
  };
}
