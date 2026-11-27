// Integration tests: need a Redis in REDIS_URL. They pin down the BullMQ behaviour the design relies on.
import { jobOptions } from '@lomi/shared';
import { Queue, Worker } from 'bullmq';
import { afterEach, beforeEach, expect, it } from 'vitest';

const connection = { url: process.env.REDIS_URL };
let queue: Queue;
let worker: Worker | undefined;
let runs: string[];

beforeEach(() => {
  // A private queue, so the real worker never picks these jobs up.
  queue = new Queue(`itest-${Date.now()}-${Math.random().toString(36).slice(2)}`, { connection });
  runs = [];
});
afterEach(async () => {
  await worker?.close();
  worker = undefined;
  await queue.obliterate({ force: true });
  await queue.close();
});

const consume = (handler: () => Promise<void> = async () => {}) => {
  worker = new Worker(
    queue.name,
    async (job) => {
      runs.push(job.id!);
      await handler();
    },
    { connection },
  );
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 500));
const counts = () => queue.getJobCounts('waiting', 'active', 'completed', 'failed');
const add = (options: Parameters<Queue['add']>[2]) => queue.add('extract', {}, options);

it('ignores a second add while the job is still waiting', async () => {
  await add(jobOptions('v1'));
  await add(jobOptions('v1'));

  expect((await counts()).waiting).toBe(1);
});

it('ignores an add while the job is active', async () => {
  let finish!: () => void;
  consume(() => new Promise<void>((resolve) => (finish = resolve)));
  await add(jobOptions('v1'));
  await expect.poll(() => runs.length).toBe(1);

  await add(jobOptions('v1'));
  expect(await counts()).toMatchObject({ active: 1, waiting: 0 });
  finish();
  await settle();
  expect(runs).toEqual(['v1']);
});

it('THE TRAP: without removeOnComplete a finished job silently swallows the next add', async () => {
  consume();
  await add({ jobId: 'v1' });
  await expect.poll(async () => (await counts()).completed).toBe(1);

  await add({ jobId: 'v1' });
  await settle();
  expect(runs).toEqual(['v1']);
});

it('with our options the same version can be queued again after it completed', async () => {
  consume();
  await add(jobOptions('v1'));
  await expect.poll(() => runs.length).toBe(1);
  await settle();

  await add(jobOptions('v1'));
  await expect.poll(() => runs.length).toBe(2);
});

it('with our options the same version can be queued again after it failed', async () => {
  consume(async () => {
    if (runs.length === 1) throw new Error('boom');
  });
  await add(jobOptions('v1'));
  await expect.poll(() => runs.length).toBe(1);
  await settle();
  expect((await counts()).failed).toBe(0);

  await add(jobOptions('v1'));
  await expect.poll(() => runs.length).toBe(2);
});
