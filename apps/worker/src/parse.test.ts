import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { parsePdf } from './parse.js';

const fixture = (name: string) =>
  new Uint8Array(readFileSync(new URL(`../../../fixtures/documents/${name}`, import.meta.url)));

it('reads the fixture text line by line, leaving the caller bytes intact', async () => {
  const bytes = fixture('invoice-001.pdf');
  const size = bytes.byteLength;

  expect((await parsePdf(bytes)).split('\n')).toContain('Total Due: $5,230.29');
  expect(bytes.byteLength).toBe(size);
});

it('rejects a file that is not a PDF', async () => {
  await expect(parsePdf(new TextEncoder().encode('%PDF-1.7 not really'))).rejects.toThrow();
});
