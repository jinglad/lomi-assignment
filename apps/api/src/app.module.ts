import { PrismaClient } from '@lomi/db';
import { EXTRACTION_QUEUE } from '@lomi/shared';
import { Module } from '@nestjs/common';
import { Queue } from 'bullmq';
import { HealthController } from './health.controller.js';

@Module({
  controllers: [HealthController],
  providers: [
    { provide: PrismaClient, useFactory: () => new PrismaClient() },
    {
      provide: Queue,
      useFactory: () => {
        const queue = new Queue(EXTRACTION_QUEUE, { connection: { url: process.env.REDIS_URL } });
        // Without a listener, a Redis outage would crash the process.
        queue.on('error', (error) => console.error('queue:', error.message));
        return queue;
      },
    },
  ],
})
export class AppModule {}
