import type { ExpectedField } from '@lomi/shared';
import { describe, expect, it } from 'vitest';
import { buildExtractionRequest, parseExtractionReply } from './extraction.js';

const fields: ExpectedField[] = [
  { field: 'due_date', type: 'date' },
  { field: 'total_amount', type: 'money' },
];
const answer = {
  due_date: { found: true, value: '2025-10-14', evidence: 'Due Date: 2025-10-14', reason: '' },
  total_amount: { found: false, value: '', evidence: '', reason: 'no total stated' },
};
const reply = (text: string, stop_reason = 'end_turn') => ({
  stop_reason,
  content: [{ type: 'thinking' }, { type: 'text', text }],
});

describe('buildExtractionRequest', () => {
  const request = buildExtractionRequest('some-model', fields, 'THE DOCUMENT TEXT');

  it('sends the parsed text and asks for exactly the expected fields', () => {
    const { schema } = request.output_config.format;

    expect(request.model).toBe('some-model');
    expect(request.messages[0].content).toContain('<document>\nTHE DOCUMENT TEXT\n</document>');
    expect(schema.required).toEqual(['due_date', 'total_amount']);
    expect(schema.additionalProperties).toBe(false);
    expect(Object.keys(schema.properties)).toEqual(['due_date', 'total_amount']);
  });
});

describe('parseExtractionReply', () => {
  it('reads the answer from the text block, with unfound fields as null', () => {
    expect(parseExtractionReply(reply(JSON.stringify(answer)), fields)).toEqual({
      due_date: { value: '2025-10-14', evidence: 'Due Date: 2025-10-14', reason: '' },
      total_amount: { value: null, evidence: null, reason: 'no total stated' },
    });
  });

  it.each([
    ['a refusal', reply(JSON.stringify(answer), 'refusal'), /refused/],
    ['a truncated reply', reply('{"due_date":', 'max_tokens'), /cut off/],
    ['another stop reason', reply(JSON.stringify(answer), 'pause_turn'), /unexpected stop reason/],
    ['an empty reply', reply('  '), /empty reply/],
    ['text that is not JSON', reply('Sure! Here are the values'), /malformed reply/],
    ['a missing field', reply(JSON.stringify({ due_date: answer.due_date })), /malformed reply: total_amount/],
    ['a wrong type', reply(JSON.stringify({ ...answer, due_date: 'tomorrow' })), /malformed reply: due_date/],
  ])('fails the whole extraction on %s', (_, bad, message) => {
    expect(() => parseExtractionReply(bad, fields)).toThrow(message);
  });
});
