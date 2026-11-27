// Stands in for the Anthropic Messages API during `pnpm scenarios`: free, and slow on purpose so an
// extraction can be interrupted. "Finds" every requested field but the last, quoting the first line.
import { createServer } from 'node:http';

const DELAY_MS = Number(process.env.FAKE_DELAY_MS ?? 10_000);

createServer((request, response) => {
  let body = '';
  request.on('data', (chunk) => (body += chunk));
  request.on('end', () => {
    const { model, messages, output_config } = JSON.parse(body);
    const firstLine = messages[0].content.split('<document>\n')[1].split('\n')[0];
    const fields = output_config.format.schema.required;
    const answer = Object.fromEntries(
      fields.map((field, index) => [
        field,
        index < fields.length - 1
          ? { found: true, value: `fake ${field}`, evidence: firstLine, reason: '' }
          : { found: false, value: '', evidence: '', reason: 'not stated in the document' },
      ]),
    );
    setTimeout(() => {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify({
          id: 'msg_fake',
          type: 'message',
          role: 'assistant',
          model,
          content: [{ type: 'text', text: JSON.stringify(answer) }],
          stop_reason: 'end_turn',
          stop_sequence: null,
          usage: { input_tokens: 0, output_tokens: 0 },
        }),
      );
    }, DELAY_MS);
  });
}).listen(4000, () => console.log(`fake model listening, ${DELAY_MS}ms per reply`));
