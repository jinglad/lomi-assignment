import { expect, it } from 'vitest';
import { countStates, effectiveValue, reviewableVersion, reviewState } from './review.js';

const approved = { action: 'approved', correctedValue: null, carriedFromReviewId: null } as const;
const corrected = { action: 'corrected', correctedValue: '12', carriedFromReviewId: null } as const;
const carried = { ...corrected, carriedFromReviewId: 7 };

it('derives the state from the latest review only', () => {
  expect([undefined, approved, corrected, carried].map(reviewState)).toEqual([
    'pending',
    'approved',
    'corrected',
    'carried_over',
  ]);
});

it('uses the correction when there is one, otherwise what was extracted', () => {
  expect(effectiveValue('10', undefined)).toBe('10');
  expect(effectiveValue('10', approved)).toBe('10');
  expect(effectiveValue('10', corrected)).toBe('12');
  expect(effectiveValue('10', carried)).toBe('12');
  expect(effectiveValue(null, undefined)).toBeNull();
});

it('counts each value in exactly one bucket', () => {
  expect(countStates(['pending', 'pending', 'approved', 'corrected', 'carried_over'])).toEqual({
    total: 5,
    pending: 2,
    approved: 1,
    corrected: 1,
    carriedOver: 1,
  });
});

it('reviews the latest extracted version, even when a newer one is running or has failed', () => {
  const version = (versionNumber: number, status: 'extracted' | 'failed' | 'queued' | 'superseded') => ({
    versionNumber,
    status,
  });

  expect(reviewableVersion([version(1, 'extracted'), version(2, 'failed')])?.versionNumber).toBe(1);
  expect(reviewableVersion([version(3, 'queued'), version(2, 'extracted'), version(1, 'extracted')])?.versionNumber).toBe(2);
  expect(reviewableVersion([version(1, 'superseded'), version(2, 'failed')])).toBeUndefined();
});
