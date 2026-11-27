import { readFile } from 'node:fs/promises';
import { firstVersions } from '@lomi/core';
import { manifestSchema } from '@lomi/shared';
import { PrismaClient } from '@prisma/client';

const fixtures = new URL('../../../fixtures/', import.meta.url);
const manifest = manifestSchema.parse(
  JSON.parse(await readFile(new URL('documents.json', fixtures), 'utf8')),
);

const prisma = new PrismaClient();
for (const { id, type, title, file } of firstVersions(manifest)) {
  const pdf = new Uint8Array(await readFile(new URL(file, fixtures)));
  // Empty update: a re-run never touches a document that already exists.
  await prisma.document.upsert({
    where: { id },
    update: {},
    create: { id, type, title, versions: { create: { versionNumber: 1, pdf } } },
  });
}
await prisma.$disconnect();
console.log('seed done');
