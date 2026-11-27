import { ConflictError, NotFoundError } from '@lomi/db';
import { ArgumentsHost, Catch, ConflictException, NotFoundException } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';

/** Turns the rules enforced in @lomi/db into 404 and 409. */
@Catch(NotFoundError, ConflictError)
export class LifecycleErrorFilter extends BaseExceptionFilter {
  override catch(error: Error, host: ArgumentsHost) {
    const Http = error instanceof NotFoundError ? NotFoundException : ConflictException;
    super.catch(new Http(error.message), host);
  }
}
