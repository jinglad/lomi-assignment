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

it('rejects a valid PDF that has no text, such as a scan', async () => {
  const blank = `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj
trailer<</Root 1 0 R>>
%%EOF`;

  await expect(parsePdf(new TextEncoder().encode(blank))).rejects.toThrow('PDF has no extractable text');
});

it('rejects a file that is not a PDF', async () => {
  await expect(parsePdf(new TextEncoder().encode('%PDF-1.7 not really'))).rejects.toThrow();
});
