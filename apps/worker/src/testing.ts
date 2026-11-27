// A mocked model for tests: replies with whatever answers it is given, no network.
import type { ModelReply } from '@lomi/core';
import type { Llm } from './llm.js';

/** [value, quoted evidence]; null means the model says the field is not there. */
export type Answers = Record<string, [string, string] | null>;

export const reply = (text: string, stop_reason = 'end_turn'): ModelReply => ({
  stop_reason,
  content: [{ type: 'text', text }],
});

export const answering = (answers: Answers): ModelReply =>
  reply(
    JSON.stringify(
      Object.fromEntries(
        Object.entries(answers).map(([field, found]) => [
          field,
          found
            ? { found: true, value: found[0], evidence: found[1], reason: '' }
            : { found: false, value: '', evidence: '', reason: 'not stated in the document' },
        ]),
      ),
    ),
  );

export const mockLlm = (...replies: ModelReply[]) => {
  const requests: string[] = [];
  const llm: Llm = {
    model: 'mock',
    call: async (request) => {
      requests.push(request.messages[0].content);
      return replies[Math.min(requests.length, replies.length) - 1];
    },
  };
  return Object.assign(llm, { requests });
};

/** What a model might answer for the fixture invoice. */
export const INVOICE_V1: Answers = {
  invoice_number: ['INV-2025-0847', 'Invoice Number: INV-2025-0847'],
  issue_date: ['2025-09-14', 'Issue Date: 2025-09-14'],
  due_date: ['2025-10-14', 'Due Date: 2025-10-14'],
  vendor_name: ['MERIDIAN OFFICE SUPPLIES LLC', 'MERIDIAN OFFICE SUPPLIES LLC'],
  total_amount: ['5230.29', 'Total Due: $5,230.29'],
};

/**
 * The revised invoice, deliberately read differently for the unchanged fields: a narrower quote,
 * another passage that also contains the date, other letter case.
 */
export const INVOICE_V2: Answers = {
  invoice_number: ['INV-2025-0847', 'INV-2025-0847'],
  issue_date: ['2025-09-14', 'supersedes the version issued on 2025-09-14'],
  due_date: ['2025-11-13', 'Due Date: 2025-11-13'],
  vendor_name: ['Meridian Office Supplies LLC', 'MERIDIAN OFFICE SUPPLIES LLC'],
  total_amount: ['$6,126.45', 'Total Due: $6,126.45'],
};
