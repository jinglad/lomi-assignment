// End-to-end click-through of the review UI: `pnpm e2e`.
// Builds a throwaway copy of the stack (own ports, own data, fake model: free, your key is not used)
// and removes it afterwards. Needs Docker, Google Chrome (or CHROME_PATH) and Node 24.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { CHROME, openChrome } from './browser.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const FIXTURES = join(ROOT, 'fixtures/documents');
const WEB = 'http://127.0.0.1:8180/';
const FAKE = 'lomi-e2e-fake';

if (typeof WebSocket === 'undefined') throw new Error('needs Node 24 (run `nvm use`)');
if (!existsSync(CHROME)) throw new Error(`Chrome not found at ${CHROME}; set CHROME_PATH`);

const docker = (args, options = {}) =>
  execFileSync('docker', args, {
    cwd: ROOT,
    stdio: ['ignore', 'ignore', 'pipe'],
    // These take precedence over .env, so the real key never reaches this stack.
    env: { ...process.env, EXTRACTION_BASE_URL: `http://${FAKE}:4000`, ANTHROPIC_API_KEY: 'fake' },
    ...options,
  });
const compose = (...args) =>
  docker(['compose', '-p', 'lomi-e2e', '-f', 'docker-compose.yml', '-f', 'scripts/e2e/compose.yml', ...args]);
const removeStack = () => {
  try {
    docker(['rm', '-f', FAKE]);
  } catch {
    // was not running
  }
  compose('down', '-v', '--rmi', 'local');
};

let failures = 0;
const check = (label, ok, detail = '') => {
  if (!ok) failures++;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  (${detail})` : ''}`);
};

async function clickThrough(page, scratch) {
  const broken = join(scratch, 'broken.pdf');
  writeFileSync(broken, '%PDF-1.7 broken');

  const is = (js) => page.evaluate(js);
  const q = JSON.stringify;
  const text = (selector) => is(`document.querySelector(${q(selector)})?.innerText ?? ''`);
  const click = (js) => is(`(() => { const el = ${js}; if (!el) return false; el.click(); return true; })()`);
  const button = (name) =>
    `[...document.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? b.innerText) === ${q(name)})`;
  const link = (label) => `[...document.querySelectorAll('a')].find((a) => a.innerText === ${q(label)})`;
  const setValue = (selector, value, event = 'input') =>
    is(`(() => { const el = document.querySelector(${q(selector)});
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, ${q(value)});
      el.dispatchEvent(new Event(${q(event)}, { bubbles: true })); })()`);
  const row = (...parts) =>
    `[...document.querySelectorAll('tbody tr')].some((r) => ${q(parts)}.every((part) => r.innerText.includes(part)))`;
  const rows = `document.querySelectorAll('tbody tr').length`;
  const fields = `document.querySelectorAll('li.field').length`;
  const posts = () => page.apiRequests.filter((request) => request.startsWith('POST')).length;
  const idle = async () => {
    await sleep(1500);
    const before = page.apiRequests.length;
    await sleep(5000);
    return page.apiRequests.length === before;
  };
  const newVersionOf = (title) => `input[aria-label^="Upload a new version of ${title}"]`;

  console.log('\nList');
  await page.goto(WEB);
  check('three seeded documents, all to review',
    await page.waitFor(`${rows} === 3 && document.querySelectorAll('tbody .badge.pending').length === 3`, 90));
  check('headline says what needs attention', (await text('.headline')) === '3 documents need review.');
  check('no requests while nothing is queued or extracting', await idle());

  console.log('\nThe type selector belongs to the upload form and is not a filter');
  const PICKER = 'form.upload select[name=type]';
  check('it is the only selector, inside the titled upload box, labelled "Document type"',
    await is(`document.querySelectorAll('select').length === 1
      && document.querySelector('form.upload h2')?.innerText === 'Upload a new document'
      && document.querySelector(${q(PICKER)}).labels[0].innerText.startsWith('Document type')`));
  check('it starts unset', await is(`document.querySelector(${q(PICKER)}).value === ''`));
  await setValue(PICKER, 'lease', 'change');
  await sleep(500);
  check('choosing a type leaves the list alone', (await is(rows)) === 3);
  await setValue(PICKER, '', 'change');
  await page.setFile('input[name=file]', broken);
  const sent = posts();
  await click(button('Upload document'));
  await sleep(1000);
  check('without a type, nothing is uploaded', posts() === sent);

  console.log('\nA new document that fails');
  await setValue(PICKER, 'invoice', 'change');
  await click(button('Upload document'));
  check('appears and ends failed', await page.waitFor(row('broken.pdf', 'Failed')));
  check('sorts after the documents needing review',
    await is(`[...document.querySelectorAll('tbody tr')][3].innerText.includes('broken.pdf')`));
  check('polling stops', await idle());
  await click(link('broken.pdf'));
  check('shows the error and a retry button',
    await page.waitFor(`document.querySelector('.notice.failed')?.innerText.includes('Invalid PDF') && !!${button('Retry extraction')}`));
  const beforeRetry = page.apiRequests.length;
  await click(button('Retry extraction'));
  await sleep(2500);
  check('retry is sent, and it fails again, still visible',
    page.apiRequests.slice(beforeRetry).some((r) => r.endsWith('/retry'))
      && (await page.waitFor(`document.querySelector('.notice.failed')?.innerText.includes('Invalid PDF')`)));

  console.log('\nReview');
  await page.goto(`${WEB}#/documents/doc-invoice-001`);
  await page.waitFor(`${fields} === 5`);
  check('five to review, and the gap shows its reason',
    (await text('h2')) === '5 to review' && (await text('.gap-reason')).includes('not stated'));
  await click(button('Approve: Due date'));
  check('approve: badge changes and it moves below pending',
    await page.waitFor(`[...document.querySelectorAll('li.field')].at(-1).dataset.field === 'due_date'
      && document.querySelector('[data-field=due_date] .badge').innerText === 'Approved'`));
  await click(button('Correct: Invoice number'));
  await page.waitFor(`!!document.querySelector('[data-field=invoice_number] input[name=value]')`);
  await setValue('[data-field=invoice_number] input[name=value]', 'INV-FIXED');
  await setValue('[data-field=invoice_number] input[name=note]', 'checked against ledger');
  await click(button('Save correction'));
  check('correct: new value, extracted value and note shown',
    await page.waitFor(`['INV-FIXED', 'Extracted as', 'checked against ledger', 'Corrected']
      .every((part) => document.querySelector('[data-field=invoice_number]').innerText.includes(part))`));
  await click(`document.querySelector('[data-field=total_amount] button.primary')`);
  check('a gap can be confirmed missing',
    await page.waitFor(`document.querySelector('[data-field=total_amount]').innerText.includes('Confirmed missing')`));

  console.log('\nA new version needs confirming');
  await page.goto(`${WEB}#/`);
  await page.waitFor(`${rows} === 4`);
  const uploads = posts();
  page.accept = false;
  await page.setFile(newVersionOf('Invoice'), join(FIXTURES, 'invoice-001.v2.pdf'));
  await sleep(1000);
  const asked = page.dialogs.at(-1) ?? '';
  check('it names the file and the version it will become',
    asked.includes('invoice-001.v2.pdf') && asked.includes('version 2') && !asked.includes('superseded'), asked);
  check('cancelling uploads nothing', posts() === uploads);
  page.accept = true;
  await page.setFile(newVersionOf('Invoice'), join(FIXTURES, 'invoice-001.v2.pdf'));
  check('confirming uploads, and the row shows the running time',
    await page.waitFor(`[...document.querySelectorAll('tbody tr')].some((r) => /Extracting for \\d+s/.test(r.innerText))`, 15));
  check('while v2 runs, the list still offers v1 for review', await is(row('Invoice —', 'on version 1')));
  page.accept = false;
  await page.setFile(newVersionOf('Invoice'), join(FIXTURES, 'invoice-001.v2.pdf'));
  await sleep(500);
  check('a further upload warns it will supersede the running one', (page.dialogs.at(-1) ?? '').includes('will be superseded'));
  page.accept = true;
  // Straight to the detail page: these two must be seen before the fake model replies.
  await page.goto(`${WEB}#/documents/doc-invoice-001`);
  check('detail shows it extracting and links to the reviewable v1',
    await page.waitFor(`/Extracting for \\d+s/.test(document.querySelector('.meta')?.innerText)
      && !!${link('Version 1 can still be reviewed')}`, 5));
  const polled = page.apiRequests.length;
  await sleep(2500);
  check('polls while extracting', page.apiRequests.length > polled);
  check('then shows v2 values', await page.waitFor(`${fields} === 5`));
  const v2 = await is(`[...document.querySelectorAll('li.field')].map((li) => li.querySelector('.badge').innerText)`);
  // Two never reviewed plus the confirmed gap (gaps never carry), then the two carried ones.
  check('pending first, then carried over',
    v2.join() === 'To review,To review,To review,Carried over,Carried over', v2.join(', '));
  check('a carried correction keeps its value and note',
    await is(`['INV-FIXED', 'carried over from version 1', 'checked against ledger']
      .every((part) => document.querySelector('[data-field=invoice_number]').innerText.includes(part))`));
  check('a pending field shows the previous version beside the new one',
    await is(`!!document.querySelector('li.field.pending .compare .before')`));
  check('polling stops', await idle());
  await setValue('.meta select', '1', 'change');
  check('v1 is now read-only', await page.waitFor(`document.querySelector('.notice')?.innerText.includes('version 1, read-only')
    && ${fields} === 5 && document.querySelectorAll('li.field button').length === 0`));

  console.log('\nWhen v2 fails, v1 stays reviewable');
  await page.goto(`${WEB}#/`);
  await page.waitFor(`${rows} === 4`);
  await page.setFile(newVersionOf('Lease'), broken);
  check('list shows the failure and what is still to review on v1',
    await page.waitFor(row('Lease', 'Failed', '5 to review', 'on version 1')));
  await click(`[...document.querySelectorAll('tbody a')].find((a) => a.innerText.startsWith('Lease'))`);
  check('v2 shows the error, a retry and a link to v1',
    await page.waitFor(`!!document.querySelector('.notice.failed') && !!${button('Retry extraction')}
      && !!${link('Version 1 can still be reviewed')}`));
  await click(link('Version 1 can still be reviewed'));
  check('v1 takes reviews',
    await page.waitFor(`document.querySelector('.notice')?.innerText.includes('still the one to review')
      && ${fields} === 5 && !!document.querySelector('li.field.pending button.primary')`));
  await click(`document.querySelector('li.field.pending button.primary')`);
  check('an approval on v1 is accepted', await page.waitFor(`document.querySelector('h2').innerText === '4 to review'`));

  check('no console errors', page.errors.length === 0, page.errors.slice(0, 3).join(' / '));
}

const scratch = mkdtempSync(join(tmpdir(), 'lomi-e2e-'));
let page;
process.once('SIGINT', () => {
  removeStack();
  process.exit(130);
});
try {
  console.log('Building a throwaway stack with a fake model…');
  removeStack(); // in case an earlier run was interrupted
  compose('build');
  // Slow enough to look at a running extraction before it finishes.
  compose('run', '-d', '--no-deps', '--name', FAKE, '-e', 'FAKE_DELAY_MS=10000', 'api', 'node', '/app/scripts/fake-anthropic.mjs');
  compose('up', '-d');
  page = await openChrome(join(scratch, 'chrome'));
  await clickThrough(page, scratch);
} catch (error) {
  failures++;
  console.error(`\n${error.stderr?.toString() || error.message}`);
} finally {
  await page?.close();
  removeStack();
  rmSync(scratch, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} CHECK(S) FAILED` : '\nAll UI checks passed');
process.exit(failures ? 1 : 0);
