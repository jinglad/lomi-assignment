import { DEFAULT_STALE_AFTER_MS, PrismaClient, queuedVersionIds, recoverStale } from '@lomi/db';
import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { ExtractionQueue } from './extraction-queue.js';

const EVERY_MS = 30_000;
const MIN_STALE_AFTER_MS = 1000;

function staleWindow() {
  const ms = Number(process.env.STALE_AFTER_MS || DEFAULT_STALE_AFTER_MS);
  if (!(ms >= MIN_STALE_AFTER_MS)) {
    throw new Error(`STALE_AFTER_MS must be a number of milliseconds, at least ${MIN_STALE_AFTER_MS}`);
  }
  return ms;
}

/** Makes Redis match Postgres, on boot and then every 30s: covers crashes, restarts and FLUSHALL. */
@Injectable()
export class Reconciler implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(Reconciler.name);
  private timer?: NodeJS.Timeout;
  private stopped = false;
  private readonly staleAfterMs = staleWindow();

  constructor(
    private readonly db: PrismaClient,
    private readonly queue: ExtractionQueue,
  ) {}

  onApplicationBootstrap() {
    void this.tick();
  }

  onModuleDestroy() {
    this.stopped = true;
    clearTimeout(this.timer);
  }

  private async tick() {
    try {
      for (const { id, status } of await recoverStale(this.db, this.staleAfterMs)) {
        this.logger.warn(`stale extraction ${id} -> ${status}`);
      }
      // Adding a version that is already in the queue does nothing (jobId = versionId).
      for (const id of await queuedVersionIds(this.db)) this.queue.enqueue(id);
    } catch (error) {
      this.logger.error(`reconcile failed: ${(error as Error).message}`);
    }
    // Chained rather than setInterval, so runs never overlap.
    if (!this.stopped) this.timer = setTimeout(() => void this.tick(), EVERY_MS);
  }
}
