import type { DocumentSummary, ValueSummary, VersionStatus } from '@lomi/shared';
import { expect, it } from 'vitest';
import {
  attentionHeadline,
  byAttention,
  confirmNewVersion,
  describeReview,
  elapsed,
  fieldLabel,
  pendingFirst,
} from './view-model';

const doc = (id: string, status: VersionStatus, pending = 0): DocumentSummary => ({
  id,
  type: 'invoice',
  title: id,
  version: { number: 1, status, error: null, claimedAt: null },
  reviewableVersion: 1,
  progress: { total: 5, pending, approved: 0, corrected: 0, carriedOver: 0 },
});

it('lists documents to review first, then failures, then work in progress, keeping API order within each', () => {
  const documents = [
    doc('done', 'extracted'),
    doc('running', 'extracting'),
    doc('review-a', 'extracted', 2),
    doc('broken', 'failed'),
    doc('review-b', 'extracted', 5),
    doc('waiting', 'queued'),
  ];

  expect(byAttention(documents).map((d) => d.id)).toEqual(['review-a', 'review-b', 'broken', 'running', 'waiting', 'done']);
  expect(attentionHeadline(documents)).toBe('2 documents need review. 1 failed.');
  expect(attentionHeadline([doc('done', 'extracted')])).toBe('Nothing needs your attention.');
});

it('puts pending fields first without otherwise reordering', () => {
  const values = [
    { field: 'a', reviewState: 'approved' as const },
    { field: 'b', reviewState: 'pending' as const },
    { field: 'c', reviewState: 'carried_over' as const },
    { field: 'd', reviewState: 'pending' as const },
  ];

  expect(pendingFirst(values).map((v) => v.field)).toEqual(['b', 'd', 'a', 'c']);
});

it('describes a review in words', () => {
  const base: ValueSummary = {
    value: '10',
    evidence: 'Total: 10',
    gapReason: null,
    effectiveValue: '10',
    reviewState: 'pending',
    review: null,
  };
  const approved = { action: 'approved' as const, correctedValue: null, note: null };
  const corrected = { action: 'corrected' as const, correctedValue: '12', note: 'typo' };

  expect(describeReview(base)).toBe('Not reviewed');
  expect(describeReview({ ...base, reviewState: 'approved', review: approved })).toBe('Approved');
  expect(describeReview({ ...base, reviewState: 'corrected', review: corrected })).toBe('Corrected to 12');
  expect(describeReview({ ...base, reviewState: 'carried_over', review: corrected })).toBe('Corrected to 12, carried over');
  expect(describeReview({ ...base, value: null, reviewState: 'approved', review: approved })).toBe('Confirmed missing');
});

it('formats a running time and a field name', () => {
  const since = '2026-01-01T00:00:00.000Z';
  expect(elapsed(since, Date.parse(since) + 9_400)).toBe('9s');
  expect(elapsed(since, Date.parse(since) + 125_000)).toBe('2m 05s');
  expect(elapsed(since, Date.parse(since) - 3_000)).toBe('0s');
  expect(fieldLabel('year_over_year_rent_growth')).toBe('Year over year rent growth');
});

it('names the file and the version it will become, and warns when it supersedes a running one', () => {
  const current = { ...doc('Invoice', 'extracted'), title: 'Invoice' };
  expect(confirmNewVersion('v2.pdf', current)).toBe('Upload "v2.pdf" as version 2 of Invoice?');

  const running = { ...current, version: { ...current.version, number: 2, status: 'extracting' as const } };
  expect(confirmNewVersion('v3.pdf', running)).toBe(
    'Upload "v3.pdf" as version 3 of Invoice?\n\nVersion 2 is still being extracted and will be superseded.',
  );
});
