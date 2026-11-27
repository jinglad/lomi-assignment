import type { ReviewCounts, ReviewState } from '@lomi/shared';

type LatestReview = {
  action: 'approved' | 'corrected';
  correctedValue: string | null;
  carriedFromReviewId: number | null;
};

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
