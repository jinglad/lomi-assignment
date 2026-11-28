import { countStates } from '@lomi/core';
import { addVersion, createDocument, PrismaClient, retryDocument } from '@lomi/db';
import { documentType, type DocumentSummary, type DocumentView, type Progress } from '@lomi/shared';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { listDocuments, loadDocument } from './document-view.js';
import { ExtractionQueue } from './extraction-queue.js';

type Upload = { buffer: Buffer; originalname: string };

const MAX_PDF_BYTES = 10_485_760; // 10 MB

// Anything within the size limit is accepted: a file that is not a readable PDF ends up `failed`.
const PdfUpload = () => UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_PDF_BYTES, files: 1 } }));

function required(file: Upload | undefined) {
  if (!file) throw new BadRequestException('a multipart "file" field is required');
  return { title: file.originalname, pdf: new Uint8Array(file.buffer) };
}

@Controller('documents')
export class DocumentsController {
  constructor(
    private readonly db: PrismaClient,
    private readonly queue: ExtractionQueue,
  ) {}

  @Post()
  @PdfUpload()
  async create(@UploadedFile() file: Upload | undefined, @Body('type') type: unknown) {
    const parsed = documentType.safeParse(type);
    if (!parsed.success) throw new BadRequestException(`type must be one of: ${documentType.options.join(', ')}`);
    const { documentId, version } = await createDocument(this.db, { type: parsed.data, ...required(file) });
    this.queue.enqueue(version.id);
    return { id: documentId, version: { number: version.versionNumber, status: version.status } };
  }

  @Post(':id/versions')
  @PdfUpload()
  async createVersion(@Param('id') id: string, @UploadedFile() file: Upload | undefined) {
    const version = await addVersion(this.db, id, required(file).pdf);
    this.queue.enqueue(version.id);
    return { id, version: { number: version.versionNumber, status: version.status } };
  }

  @Post(':id/retry')
  @HttpCode(HttpStatus.OK)
  async retry(@Param('id') id: string) {
    const version = await retryDocument(this.db, id);
    this.queue.enqueue(version.id);
    return { id, version: { number: version.versionNumber, status: version.status } };
  }

  @Get()
  list(): Promise<DocumentSummary[]> {
    return listDocuments(this.db);
  }

  @Get(':id')
  get(
    @Param('id') id: string,
    @Query('version', new ParseIntPipe({ optional: true })) version?: number,
  ): Promise<DocumentView> {
    return loadDocument(this.db, id, version);
  }

  @Get(':id/progress')
  async progress(@Param('id') id: string): Promise<Progress> {
    const current = await loadDocument(this.db, id);
    const { reviewableVersion, version } = current;
    const counted =
      reviewableVersion === null || reviewableVersion === version.number
        ? current
        : await loadDocument(this.db, id, reviewableVersion);
    return {
      version: version.number,
      status: version.status,
      reviewableVersion,
      ...countStates(counted.values.map((value) => value.reviewState)),
    };
  }
}
