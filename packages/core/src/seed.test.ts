import { readFileSync } from 'node:fs';
import { manifestSchema } from '@lomi/shared';
import { expect, it } from 'vitest';
import { firstVersions } from './seed.js';

const manifest = manifestSchema.parse(
  JSON.parse(readFileSync(new URL('../../../fixtures/documents.json', import.meta.url), 'utf8')),
);

it('seeds each manifest document at version 1, never the revised invoice', () => {
  expect(firstVersions(manifest).map(({ id, file }) => [id, file])).toEqual([
    ['doc-invoice-001', 'documents/invoice-001.pdf'],
    ['doc-lease-001', 'documents/lease-excerpt-001.pdf'],
    ['doc-report-001', 'documents/market-report-excerpt-001.pdf'],
  ]);
});
