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

/** One page showing `shown`, with a broken font map that reads every "Z" as U+0000. */
const brokenFontMap = (shown: string) =>
  new TextEncoder().encode(`%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj
4 0 obj<</Length 40>>stream
BT /F1 12 Tf 10 100 Td (${shown}) Tj ET
endstream endobj
5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica/ToUnicode 6 0 R>>endobj
6 0 obj<</Length 200>>stream
/CIDInit /ProcSet findresource begin 12 dict begin begincmap
/CMapName /X def /CMapType 2 def 1 begincodespacerange <00> <FF> endcodespacerange
2 beginbfchar <41> <0041> <5A> <0000> endbfchar endcmap end end
endstream endobj
trailer<</Root 1 0 R>>
%%EOF`);

it('drops NUL characters, which Postgres cannot store', async () => {
  expect(await parsePdf(brokenFontMap('AAZAA'))).toBe('AAAA');
});

it('rejects a PDF whose text is nothing but NUL characters', async () => {
  await expect(parsePdf(brokenFontMap('ZZZ'))).rejects.toThrow('PDF has no extractable text');
});

it('rejects a file that is not a PDF', async () => {
  await expect(parsePdf(new TextEncoder().encode('%PDF-1.7 not really'))).rejects.toThrow();
});
