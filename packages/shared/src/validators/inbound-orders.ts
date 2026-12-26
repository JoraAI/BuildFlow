/**
 * Inbound customer POs → draft Sales Orders (WhatsApp / email / upload).
 */
import { z } from 'zod';

export const inboundOrderChannelSchema = z.enum(['WHATSAPP', 'EMAIL', 'UPLOAD', 'QUOTE', 'MANUAL']);
export type InboundOrderChannel = z.infer<typeof inboundOrderChannelSchema>;

export const inboundOrderStatusSchema = z.enum([
  'RECEIVED',
  'EXTRACTING',
  'NEEDS_REVIEW',
  'ACCEPTED',
  'REJECTED',
  'FAILED',
]);
export type InboundOrderStatus = z.infer<typeof inboundOrderStatusSchema>;

export const inboundCatalogCandidateSchema = z.object({
  id: z.string().uuid(),
  name: z.string().max(200),
  score: z.coerce.number().min(0).max(1),
});
export type InboundCatalogCandidate = z.infer<typeof inboundCatalogCandidateSchema>;

export const inboundOrderLineSchema = z.object({
  description: z.string().min(1).max(500),
  sku: z.string().max(100).nullable().optional(),
  quantity: z.coerce.number().positive(),
  unit: z.string().max(40).nullable().optional(),
  rate: z.coerce.number().nonnegative().nullable().optional(),
  gstRate: z.coerce.number().nonnegative().nullable().optional(),
  resourceId: z.string().uuid().nullable().optional(),
  resourceName: z.string().max(200).nullable().optional(),
  confidence: z.coerce.number().min(0).max(1).nullable().optional(),
  unmatchedReason: z.string().max(300).nullable().optional(),
  keep: z.boolean().optional().default(true),
  catalogCandidates: z.array(inboundCatalogCandidateSchema).optional(),
  /** Set during ingest/reconcile for provenance; not used for fuzzy scoring. */
  matchMethod: z
    .enum([
      'EXACT_SKU',
      'CUSTOMER_ALIAS',
      'COMPANY_ALIAS',
      'NORMALIZED_NAME',
      'FUZZY',
      'UNMATCHED',
    ])
    .nullable()
    .optional(),
  /**
   * True when the user explicitly picked or changed the catalogue mapping in review UI.
   * ACCEPT learns fuzzy-only lines only when this is set; alias/exact/normalized matches can learn without it.
   */
  mappingVerified: z.boolean().optional(),
  docQuantity: z.coerce.number().positive().nullable().optional(),
  quantityMismatch: z.boolean().optional(),
  lineNotes: z.string().max(500).nullable().optional(),
});
export type InboundOrderLine = z.infer<typeof inboundOrderLineSchema>;

export const inboundExtractionMetaSchema = z.object({
  method: z.enum(['text', 'vision', 'vision+text']),
  visionModel: z.string().max(100).optional(),
  reconcileUsed: z.boolean().optional(),
  validationWarnings: z.array(z.string().max(300)).optional(),
});
export type InboundExtractionMeta = z.infer<typeof inboundExtractionMetaSchema>;

export const inboundOrderExtractSchema = z.object({
  customerName: z.string().max(200).nullable().optional(),
  customerPhone: z.string().max(30).nullable().optional(),
  customerEmail: z.string().max(200).nullable().optional(),
  customerGstin: z.string().max(15).nullable().optional(),
  customerId: z.string().uuid().nullable().optional(),
  externalPoNumber: z.string().max(100).nullable().optional(),
  orderDate: z.string().nullable().optional(),
  expectedDelivery: z.string().nullable().optional(),
  notes: z.string().max(2000).nullable().optional(),
  /** When set by AI extract, this is authoritative for accept/reject (hybrid pipeline). */
  isPurchaseOrder: z.boolean().optional(),
  confidence: z.coerce.number().min(0).max(1).optional().default(0),
  lines: z.array(inboundOrderLineSchema).default([]),
  extractionMeta: inboundExtractionMetaSchema.optional(),
});
export type InboundOrderExtract = z.infer<typeof inboundOrderExtractSchema>;

export const inboundOrderUploadSchema = z.object({
  fileContent: z.string().min(1),
  filename: z.string().min(1).max(255),
  contentType: z.string().default('application/octet-stream'),
  subject: z.string().max(300).optional(),
  fromAddress: z.string().max(200).optional(),
  fromPhone: z.string().max(30).optional(),
  rawText: z.string().max(50_000).optional(),
});
export type InboundOrderUploadInput = z.infer<typeof inboundOrderUploadSchema>;

export const inboundOrderListQuerySchema = z.object({
  status: inboundOrderStatusSchema.optional(),
  channel: inboundOrderChannelSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).optional().default(50),
});
export type InboundOrderListQuery = z.infer<typeof inboundOrderListQuerySchema>;

export const inboundOrderIdParamsSchema = z.object({
  id: z.string().uuid(),
});

export const patchInboundOrderSchema = z.object({
  customerId: z.string().uuid().nullable().optional(),
  customerName: z.string().min(1).max(200).optional(),
  customerPhone: z.string().max(30).nullable().optional(),
  customerEmail: z.string().max(200).nullable().optional(),
  customerGstin: z.string().max(15).nullable().optional(),
  externalPoNumber: z.string().max(100).nullable().optional(),
  orderDate: z.string().nullable().optional(),
  expectedDelivery: z.string().nullable().optional(),
  notes: z.string().max(2000).nullable().optional(),
  lines: z.array(inboundOrderLineSchema).min(1),
});
export type PatchInboundOrderInput = z.infer<typeof patchInboundOrderSchema>;

export const emailInboxSettingsSchema = z.object({
  host: z.string().min(1).max(200),
  port: z.coerce.number().int().min(1).max(65535).default(993),
  secure: z.boolean().default(true),
  user: z.string().min(1).max(200),
  /** Blank / masked keeps existing password. */
  password: z.string().max(500).optional(),
  folder: z.string().min(1).max(100).default('INBOX'),
  enabled: z.boolean().default(true),
  /** When true, advances IMAP cursor to now (skip mail already in the folder). */
  ingestFromNow: z.boolean().optional(),
});
export type EmailInboxSettingsInput = z.infer<typeof emailInboxSettingsSchema>;
