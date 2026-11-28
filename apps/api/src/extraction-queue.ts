import { EXTRACTION_JOB, jobOptions } from '@lomi/shared';
import { Injectable, Logger } from '@nestjs/common';
import { Queue } from 'bullmq';

@Injectable()
export class ExtractionQueue {
  private readonly logger = new Logger(ExtractionQueue.name);

  constructor(private readonly queue: Queue) {}

  /**
   * Call only after the DB commit. Never awaited: with Redis down `add` waits for a reconnect,
   * and Postgres already holds the work, so the reconciler re-adds anything that gets lost.
   */
  enqueue(versionId: string): void {
    this.queue.add(EXTRACTION_JOB, {}, jobOptions(versionId)).catch((error: Error) => {
      this.logger.error(`could not enqueue ${versionId}: ${error.message}`);
    });
  }
}
