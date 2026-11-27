// The brief's failure scenarios against the real compose stack: restarts, kills and FLUSHALL included.
// The model is faked (scripts/fake-anthropic.mjs), so it costs nothing and your API key is not used.
// Needs `docker compose up` and Node 24; about 3 minutes. For a development database only: it leaves
// documents with fake values behind, and `docker compose down -v` resets them.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

const API = 'http://127.0.0.1:3000';
// Slow enough to interrupt; a stale window above that, so only dead runs are recovered.
const REPLY_MS = '10000';
const FAKE_ENV = {
  EXTRACTION_BASE_URL: 'http://lomi-fake-llm:4000',
  ANTHROPIC_API_KEY: 'fake', // takes precedence over .env, so the real key never reaches the fake
  STALE_AFTER_MS: '20000',
};
const FAKE = 'lomi-fake-llm';
const fixture = (name) => readFileSync(new URL(`../fixtures/documents/${name}`, import.meta.url));
let failures = 0;

const compose = (args, env = {}) =>
  execFileSync('docker', ['compose', ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, ...env },
  });
const sql = (query) =>
  compose(['exec', '-T', 'postgres', 'psql', '-U', 'postgres', '-d', 'lomi', '-tAc', query]).trim();

function check(label, ok, detail = '') {
  if (!ok) failures++;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  (${detail})` : ''}`);
}

async function call(path, init) {
  const response = await fetch(API + path, init);
  return { status: response.status, body: await response.json() };
}
const post = (path, json) =>
  call(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(json ?? {}) });

function upload(path, bytes, base = API) {
  const form = new FormData();
  form.set('type', 'invoice');
  form.set('file', new Blob([bytes], { type: 'application/pdf' }), 'scenario.pdf');
  return fetch(base + path, { method: 'POST', body: form }).then(async (r) => ({ status: r.status, body: await r.json() }));
}
const newDocument = async (bytes = fixture('invoice-001.pdf')) => (await upload('/documents', bytes)).body.id;

/** Polls until `probe` returns something truthy; a stack that is restarting just counts as "not yet". */
async function until(probe, seconds) {
  const deadline = Date.now() + seconds * 1000;
  while (Date.now() < deadline) {
    try {
      const result = await probe();
      if (result) return result;
    } catch {
      // not reachable yet
    }
    await sleep(500);
  }
  return undefined;
}
const statusIs = (id, status, seconds = 60) =>
  until(async () => {
    const { body } = await call(`/documents/${id}`);
    return body.version?.status === status && body;
  }, seconds);
const healthy = () => until(async () => (await call('/health')).status === 200, 90);
const removeFake = () => {
  try {
    execFileSync('docker', ['rm', '-f', FAKE], { stdio: 'ignore' });
  } catch {
    // was not running
  }
};
// Whatever happens, point the worker back at the real API when we leave.
const restore = () => {
  compose(['up', '-d']);
  removeFake();
};
process.on('uncaughtException', (error) => {
  console.error(error.message);
  restore();
  process.exit(1);
});
const attemptsOf = (id) =>
  sql(`SELECT string_agg(coalesce(a.error, 'ok'), ' | ' ORDER BY a.attempt)
       FROM "ExtractionAttempt" a JOIN "DocumentVersion" v ON v.id = a."versionId" WHERE v."documentId" = '${id}'`);
const valueCount = (id) =>
  Number(
    sql(`SELECT count(*) FROM "ExtractedValue" x JOIN "DocumentVersion" v ON v.id = x."versionId"
         WHERE v."documentId" = '${id}'`),
  );

/** After an interruption: must end `extracted`, with one set of values. */
async function recovers(id, label) {
  const started = Date.now();
  const body = await statusIs(id, 'extracted', 240);
  check(`${label}: ends extracted`, Boolean(body), `after ${Math.round((Date.now() - started) / 1000)}s`);
  check(`${label}: 5 values, no duplicates`, valueCount(id) === 5, `${valueCount(id)} rows`);
  console.log(`        attempts: ${attemptsOf(id)}`);
}

console.log(`\nSetup: fake model replying after ${REPLY_MS}ms, stale window ${FAKE_ENV.STALE_AFTER_MS}ms`);
removeFake();
compose(['run', '-d', '--no-deps', '--name', FAKE, '-e', `FAKE_DELAY_MS=${REPLY_MS}`, 'api',
  'node', '/app/scripts/fake-anthropic.mjs']);
compose(['up', '-d'], FAKE_ENV);
if (!(await healthy())) throw new Error('stack did not become healthy');

console.log('\n1. Upload returns immediately');
let started = performance.now();
const first = await upload('/documents', fixture('invoice-001.pdf'));
const ms = Math.round(performance.now() - started);
check('201 well before the 10s extraction ends', first.status === 201 && ms < 1000, `${ms}ms`);
const reviewed = first.body.id;
const extracted = await statusIs(reviewed, 'extracted');
check('then extracted: 5 rows, the unfound field is a gap with a reason',
  extracted?.values.length === 5 && extracted.values.filter((v) => v.value === null && v.gapReason).length === 1);

console.log('\n2. Review and progress');
const [a, b] = extracted.values.filter((v) => v.value !== null);
check('approve', (await post(`/values/${a.id}/review`, { action: 'approve' })).body.reviewState === 'approved');
const fixed = await post(`/values/${b.id}/review`, { action: 'correct', value: 'fixed', note: 'typo' });
check('correct', fixed.body.effectiveValue === 'fixed' && fixed.body.value !== 'fixed', 'extracted value kept beside it');
check('correct without a value is rejected', (await post(`/values/${b.id}/review`, { action: 'correct' })).status === 400);
const progress = (await call(`/documents/${reviewed}/progress`)).body;
check('progress counts', progress.pending === 3 && progress.approved === 1 && progress.corrected === 1, JSON.stringify(progress));

console.log('\n3. The same version delivered again');
const versionId = sql(`SELECT id FROM "DocumentVersion" WHERE "documentId" = '${reviewed}'`);
compose(['exec', '-T', '-w', '/app/apps/api', 'api', 'node', '-e',
  `const {Queue}=require('bullmq'); const q=new Queue('extraction',{connection:{url:process.env.REDIS_URL}});
   q.add('extract',{}, {jobId:'${versionId}',removeOnComplete:true,removeOnFail:true}).then(()=>q.close())`]);
const skipped = await until(() => compose(['logs', 'worker']).includes(`version ${versionId}: skipped`), 30);
check('worker skips it: nothing to claim', Boolean(skipped));
check('still 5 values', valueCount(reviewed) === 5);

console.log('\n4. A failure is a state, and retryable');
const broken = Buffer.concat([Buffer.from('%PDF-1.7 broken'), Buffer.alloc(3 * 1024 * 1024)]);
const viaProxy = await upload('/api/documents', broken, 'http://127.0.0.1:8080');
check('3 MB upload accepted through the web proxy', viaProxy.status === 201);
const bad = viaProxy.body.id;
const failed = await statusIs(bad, 'failed');
check('broken PDF shows failed with a reason', Boolean(failed?.version.error), failed?.version.error);
const clicks = await Promise.all([post(`/documents/${bad}/retry`), post(`/documents/${bad}/retry`)]);
check('two retry clicks: one accepted, one refused', clicks.map((c) => c.status).sort().join() === '200,409');
check('fails again, still visible', Boolean(await statusIs(bad, 'failed')) && attemptsOf(bad).split(' | ').length === 2);

console.log('\n5. New version while the old one is extracting');
const raced = await newDocument();
await statusIs(raced, 'extracting', 30);
await upload(`/documents/${raced}/versions`, fixture('invoice-001.v2.pdf'));
check('v1 is superseded at once', (await call(`/documents/${raced}?version=1`)).body.version.status === 'superseded');
check('v2 ends extracted', Boolean(await statusIs(raced, 'extracted', 90)));
const v1 = (await call(`/documents/${raced}?version=1`)).body;
check('v1 result was discarded and v1 is still readable', v1.version.status === 'superseded' && v1.values.length === 0);
console.log(`        attempts: ${attemptsOf(raced)}`);

console.log('\n6. docker compose restart, mid-extraction');
const restarted = await newDocument();
check('is extracting', Boolean(await statusIs(restarted, 'extracting', 30)));
compose(['restart']);
await healthy();
await recovers(restarted, 'restart');

console.log('\n7. Worker container killed, mid-extraction');
const killed = await newDocument();
check('is extracting', Boolean(await statusIs(killed, 'extracting', 30)));
compose(['kill', 'worker']);
compose(['up', '-d', 'worker'], FAKE_ENV);
await recovers(killed, 'kill');

console.log('\n8. FLUSHALL, then restart, with work running and waiting');
const inFlight = [await newDocument(), await newDocument(), await newDocument(), await newDocument()];
const running = () =>
  sql(`SELECT string_agg(status::text, ',' ORDER BY status::text) FROM "DocumentVersion"
       WHERE "documentId" IN (${inFlight.map((id) => `'${id}'`).join()})`);
await until(() => running() === 'extracting,extracting,extracting,queued' || running() === 'queued,extracting,extracting,extracting', 30);
console.log(`        before: ${running()}`);
const durable = () =>
  sql(`SELECT (SELECT count(*) FROM "ExtractedValue") || ' values, ' || (SELECT count(*) FROM "Review") || ' reviews, '
    || (SELECT count(*) FROM "DocumentVersion" WHERE status = 'failed') || ' failed with ' ||
    (SELECT count(error) FROM "DocumentVersion" WHERE status = 'failed') || ' reasons'`);
const before = durable();
compose(['exec', '-T', 'redis', 'redis-cli', 'FLUSHALL']);
compose(['restart']);
await healthy();
check('values, reviews and failures survive', durable() === before, before);
for (const [index, id] of inFlight.entries()) await recovers(id, `document ${index + 1}`);
check('reviews still attached', (await call(`/documents/${reviewed}/progress`)).body.corrected === 1);

console.log('\n9. Postgres goes away while an extraction is finishing');
const orphaned = await newDocument();
check('is extracting', Boolean(await statusIs(orphaned, 'extracting', 30)));
compose(['stop', 'postgres']);
await sleep(Number(REPLY_MS) + 3000); // the reply arrives while there is nowhere to write it
compose(['start', 'postgres']);
await healthy();
await recovers(orphaned, 'postgres outage');

console.log('\nPointing the worker back at the real API');
restore();
console.log(failures ? `\n${failures} CHECK(S) FAILED` : '\nAll scenario checks passed');
process.exit(failures ? 1 : 0);
