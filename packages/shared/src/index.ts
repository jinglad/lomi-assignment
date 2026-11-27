import { z } from 'zod';

export const EXTRACTION_QUEUE = 'extraction';

export const documentType = z.enum(['invoice', 'lease', 'market_report']);
export type DocumentType = z.infer<typeof documentType>;

/** Shape of fixtures/documents.json. */
export const manifestSchema = z.array(
  z.object({
    id: z.string(),
    type: documentType,
    title: z.string(),
    versions: z.array(z.object({ version: z.number().int(), file: z.string() })),
  }),
);
export type Manifest = z.infer<typeof manifestSchema>;

export type Health = { db: boolean; redis: boolean };
