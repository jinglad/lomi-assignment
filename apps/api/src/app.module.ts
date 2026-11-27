import { PrismaClient } from '@lomi/db';
import { EXTRACTION_QUEUE } from '@lomi/shared';
import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { Queue } from 'bullmq';
import { DocumentsController } from './documents.controller.js';
import { ExtractionQueue } from './extraction-queue.js';
import { HealthController } from './health.controller.js';
import { LifecycleErrorFilter } from './lifecycle-error.filter.js';
import { Reconciler } from './reconciler.js';
import { ValuesController } from './values.controller.js';

@Module({
  controllers: [HealthController, DocumentsController, ValuesController],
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
    ExtractionQueue,
    Reconciler,
    { provide: APP_FILTER, useClass: LifecycleErrorFilter },
  ],
})
export class AppModule {}
