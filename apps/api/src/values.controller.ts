import { PrismaClient, reviewValue } from '@lomi/db';
import { ReviewAction, reviewRequest, ReviewRequestAction, type ValueView } from '@lomi/shared';
import { BadRequestException, Body, Controller, Param, Post } from '@nestjs/common';
import { loadValue } from './document-view.js';

@Controller('values')
export class ValuesController {
  constructor(private readonly db: PrismaClient) {}

  @Post(':id/review')
  async review(@Param('id') id: string, @Body() body: unknown): Promise<ValueView> {
    const parsed = reviewRequest.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(
        parsed.error.issues.map((issue) => `${issue.path.join('.') || 'body'}: ${issue.message}`),
      );
    }
    const { data } = parsed;
    await reviewValue(
      this.db,
      id,
      data.action === ReviewRequestAction.Approve
        ? { action: ReviewAction.Approved, note: data.note }
        : { action: ReviewAction.Corrected, correctedValue: data.value, note: data.note },
    );
    return loadValue(this.db, id);
  }
}
