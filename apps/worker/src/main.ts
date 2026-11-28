import { readFile } from 'node:fs/promises';
import { PrismaClient } from '@lomi/db';
import { EXTRACTION_QUEUE, expectedFieldsSchema } from '@lomi/shared';
import { Worker } from 'bullmq';
import { anthropicLlm } from './llm.js';
import { processVersion } from './process.js';

const CONCURRENCY = 3;

const expected = expectedFieldsSchema.parse(
  JSON.parse(await readFile(new URL('../../../fixtures/expected-fields.json', import.meta.url), 'utf8')),
);
const prisma = new PrismaClient();
await prisma.$connect();
const llm = anthropicLlm();

const worker = new Worker(
  EXTRACTION_QUEUE,
  async (job) => {
    // The job id is the version id; Postgres holds everything else.
    const outcome = await processVersion(prisma, expected, llm, job.id!);
    console.log(`version ${job.id}: ${outcome}`);
  },
  // Extraction is I/O bound, and a superseded run should not hold up its replacement.
  { connection: { url: process.env.REDIS_URL }, concurrency: CONCURRENCY },
);
worker.on('ready', () => console.log(`worker ready, extracting with ${llm.model}`));
worker.on('failed', (job, error) => console.error(`job ${job?.id} crashed:`, error.message));
worker.on('error', (error) => console.error('worker:', error.message));

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    await worker.close();
    await prisma.$disconnect();
    process.exit(0);
  });
}
