import { expect, it } from 'vitest';
import { quoteAppears } from './evidence.js';

const text = 'The term shall be twenty-four (24)\nmonths, commencing on March 1, 2025.';

it('finds a quote regardless of how whitespace and line breaks fell', () => {
  expect(quoteAppears(text, 'twenty-four (24) months')).toBe(true);
  expect(quoteAppears(text, '  commencing   on\nMarch 1, 2025 ')).toBe(true);
});

it('rejects anything not verbatim, and an empty quote', () => {
  expect(quoteAppears(text, 'twenty four (24) months')).toBe(false);
  expect(quoteAppears(text, 'Twenty-four (24) months')).toBe(false);
  expect(quoteAppears(text, '')).toBe(false);
  expect(quoteAppears(text, ' \n ')).toBe(false);
});
