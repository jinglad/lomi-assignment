import { setTimeout as delay } from 'node:timers/promises';
import { PrismaClient } from '@lomi/db';
import type { Health } from '@lomi/shared';
import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { Queue } from 'bullmq';

// A Redis command waits for reconnection instead of failing, so every probe needs a deadline.
const isUp = (probe: Promise<unknown>) =>
  Promise.race([
    probe.then(
      () => true,
      () => false,
    ),
    delay(2000, false, { ref: false }),
  ]);

@Controller('health')
export class HealthController {
  constructor(
    private readonly db: PrismaClient,
    private readonly queue: Queue,
  ) {}

  @Get()
  async check(): Promise<Health> {
    const [db, redis] = await Promise.all([
      isUp(this.db.$queryRaw`SELECT 1`),
      isUp(this.queue.getJobCounts()),
    ]);
    if (!db || !redis) throw new ServiceUnavailableException({ db, redis });
    return { db, redis };
  }
}
