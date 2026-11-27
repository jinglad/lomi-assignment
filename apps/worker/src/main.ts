import { PrismaClient } from '@lomi/db';
import { EXTRACTION_QUEUE } from '@lomi/shared';
import { Worker } from 'bullmq';

const prisma = new PrismaClient();
await prisma.$connect();

// Placeholder: nothing enqueues yet. Phase 2 replaces it with claim -> parse -> extract -> commit.
const worker = new Worker(
  EXTRACTION_QUEUE,
  async (job) => {
    throw new Error(`extraction is not implemented yet (job ${job.id})`);
  },
  { connection: { url: process.env.REDIS_URL } },
);
worker.on('ready', () => console.log('worker ready: connected to Postgres and Redis'));
worker.on('error', (error) => console.error('worker:', error.message));

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    await worker.close();
    await prisma.$disconnect();
    process.exit(0);
  });
}
