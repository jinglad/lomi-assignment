import { extractText, getDocumentProxy } from 'unpdf';

export async function parsePdf(bytes: Uint8Array): Promise<string> {
  // A copy, because pdf.js detaches the buffer it is given.
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  const { text } = await extractText(pdf, { mergePages: true });
  if (!text.trim()) throw new Error('PDF has no extractable text');
  return text;
}
