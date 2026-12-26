/**
 * BuildFlow - Shared Zod validators for Accounting (invoices, bills, journal).
 */
import { z } from 'zod';

/* ------------------------------------------------------------------ */
/* Invoice                                                             */
/* ------------------------------------------------------------------ */

export const invoiceLineItemSchema = z.object({
  boqItemId: z.string().uuid().optional(),
  // INVENTORY_HORIZONTAL_PLATFORM (Phase 8.4): optional link to the item catalog
  // so margin reports can use billed amounts instead of the catalog rate.
  resourceId: z.string().uuid().optional(),
  salesOrderLineId: z.string().uuid().optional(),
  description: z.string().min(1).max(500),
  quantity: z.coerce.number().nonnegative(),
  unit: z.string().min(1).max(20),
  rate: z.coerce.number().nonnegative(),
  gstRate: z.coerce.number().min(0).max(28).default(18),
  hsnSacCode: z.string().max(15).optional(),
  previousQty: z.coerce.number().nonnegative().optional(),
  currentQty: z.coerce.number().nonnegative().optional(),
  cumulativeQty: z.coerce.number().nonnegative().optional(),
});
export type InvoiceLineItemInput = z.infer<typeof invoiceLineItemSchema>;

export const invoiceTaxModeSchema = z.enum(['GST', 'NON_GST']);

export const createInvoiceSchema = z.object({
  projectId: z.string().uuid(),
  invoiceNumber: z.string().min(1).max(50).optional(),
  clientName: z.string().min(1).max(200),
  // INVENTORY_HORIZONTAL_PLATFORM (Phase 1.1): optional link to the party master
  // (legacy rows keep free-text clientName). Company-scoped on the backend.
  customerId: z.string().uuid().optional(),
  // INVENTORY_HORIZONTAL_PLATFORM (Phase 2.1): invoice created from a sales order.
  salesOrderId: z.string().uuid().optional(),
  deliveryChallanId: z.string().uuid().optional(),
  deliveryRunId: z.string().uuid().optional(),
  clientGstin: z.string().max(15).optional(),
  clientState: z.string().max(40).optional(),
  // INVENTORY_UX_POLISH (D6): optional buyer contact details.
  clientAddress: z.string().max(500).optional(),
  clientPhone: z.string().max(20).optional(),
  invoiceDate: z.coerce.date(),
  dueDate: z.coerce.date(),
  gstRate: z.coerce.number().min(0).max(28).default(18),
  /** Inventory: GST tax invoice vs Bill of Supply (separate BS- series). */
  taxMode: invoiceTaxModeSchema.optional().default('GST'),
  /** Optional CGST % override (intra-state). Default = gstRate / 2. */
  cgstRate: z.coerce.number().min(0).max(28).optional().nullable(),
  /** Optional SGST % override (intra-state). Default = gstRate / 2. */
  sgstRate: z.coerce.number().min(0).max(28).optional().nullable(),
  tdsEnabled: z.boolean().default(false),
  tdsRate: z.coerce.number().min(0).max(30).default(2),
  notes: z.string().max(2000).optional(),
  invoiceType: z.enum(['STANDARD', 'RUNNING_ACCOUNT', 'MILESTONE']).default('STANDARD'),
  raSequence: z.coerce.number().int().positive().optional(),
  milestoneLabel: z.string().max(200).optional(),
  retentionPct: z.coerce.number().min(0).max(100).default(0),
  /** Sheet-level discount % off line sum (before GST). */
  discountPct: z.coerce.number().min(0).max(100).optional(),
  /** Absolute sheet discount ₹; used when pct omitted or as override. */
  discountAmount: z.coerce.number().nonnegative().optional(),
  lineItems: z.array(invoiceLineItemSchema).min(1),
});
export type CreateInvoiceInput = z.infer<typeof createInvoiceSchema>;

export const updateInvoiceSchema = z.object({
  clientName: z.string().min(1).max(200).optional(),
  clientGstin: z.string().max(15).optional(),
  clientState: z.string().max(40).optional(),
  // INVENTORY_UX_POLISH (D6): optional buyer contact details.
  clientAddress: z.string().max(500).optional().nullable(),
  clientPhone: z.string().max(20).optional().nullable(),
  invoiceDate: z.coerce.date().optional(),
  dueDate: z.coerce.date().optional(),
  gstRate: z.coerce.number().min(0).max(28).optional(),
  taxMode: invoiceTaxModeSchema.optional(),
  cgstRate: z.coerce.number().min(0).max(28).optional().nullable(),
  sgstRate: z.coerce.number().min(0).max(28).optional().nullable(),
  tdsEnabled: z.boolean().optional(),
  tdsRate: z.coerce.number().min(0).max(30).optional(),
  notes: z.string().max(2000).optional(),
  discountPct: z.coerce.number().min(0).max(100).optional(),
  discountAmount: z.coerce.number().nonnegative().optional(),
  lineItems: z.array(invoiceLineItemSchema).optional(),
});
export type UpdateInvoiceInput = z.infer<typeof updateInvoiceSchema>;

export const recordPaymentSchema = z.object({
  amount: z.coerce.number().positive(),
  paymentDate: z.coerce.date().optional(),
  reference: z.string().max(100).optional(),
  method: z.enum(['CASH', 'BANK', 'UPI', 'CARD', 'OTHER']).default('BANK'),
});
export type RecordPaymentInput = z.infer<typeof recordPaymentSchema>;

/* ------------------------------------------------------------------ */
/* Bill                                                                */
/* ------------------------------------------------------------------ */

export const createBillLineSchema = z.object({
  resourceId: z.string().uuid().optional(),
  description: z.string().min(1).max(500),
  quantity: z.coerce.number().nonnegative().optional(),
  unit: z.string().max(40).optional(),
  rate: z.coerce.number().nonnegative().optional(),
  amount: z.coerce.number().nonnegative(),
  gstRate: z.coerce.number().nonnegative().default(0),
  hsnSacCode: z.string().max(20).optional(),
});
export type CreateBillLineInput = z.infer<typeof createBillLineSchema>;

export const createBillSchema = z.object({
  projectId: z.string().uuid(),
  billNumber: z.string().min(1).max(50).optional(),
  vendorName: z.string().min(1).max(200),
  // INVENTORY_HORIZONTAL_PLATFORM (Phase 1.1): optional link to the party master.
  vendorId: z.string().uuid().optional(),
  vendorGstin: z.string().max(15).optional(),
  vendorState: z.string().max(40).optional(),
  billDate: z.coerce.date(),
  dueDate: z.coerce.date().optional(),
  subtotal: z.coerce.number().nonnegative(),
  gstAmount: z.coerce.number().nonnegative().default(0),
  tdsAmount: z.coerce.number().nonnegative().default(0),
  category: z.enum(['MATERIAL', 'LABOUR', 'EQUIPMENT', 'SUBCONTRACTOR', 'OTHER']).default('OTHER'),
  notes: z.string().max(2000).optional(),
  // PROC-B3: Link bill to purchase order for procurement workflow.
  purchaseOrderId: z.string().uuid().optional(),
  // R10-B4: PO number hint from AI extract - service resolves to purchaseOrderId.
  poNumberHint: z.string().max(100).optional(),
  // PROC-B5: Vendor invoice attachment (PDF/image URL from storage).
  attachmentUrl: z.string().max(2000).optional(),
  /** Manual inventory bills: line breakdown stored on billSnapshot. */
  lines: z.array(createBillLineSchema).min(1).max(200).optional(),
});
export type CreateBillInput = z.infer<typeof createBillSchema>;

export const updateBillSchema = z.object({
  vendorName: z.string().min(1).max(200).optional(),
  vendorGstin: z.string().max(15).optional(),
  vendorState: z.string().max(40).optional(),
  billDate: z.coerce.date().optional(),
  dueDate: z.coerce.date().optional(),
  subtotal: z.coerce.number().nonnegative().optional(),
  gstAmount: z.coerce.number().nonnegative().optional(),
  tdsAmount: z.coerce.number().nonnegative().optional(),
  category: z.enum(['MATERIAL', 'LABOUR', 'EQUIPMENT', 'SUBCONTRACTOR', 'OTHER']).optional(),
  notes: z.string().max(2000).optional(),
});
export type UpdateBillInput = z.infer<typeof updateBillSchema>;

/* ------------------------------------------------------------------ */
/* Journal Entry                                                       */
/* ------------------------------------------------------------------ */

export const createJournalSchema = z.object({
  projectId: z.string().uuid().optional(),
  entryDate: z.coerce.date(),
  description: z.string().max(500).optional(),
  reference: z.string().max(100).optional(),
  debitAccount: z.string().min(1).max(100),
  creditAccount: z.string().min(1).max(100),
  amount: z.coerce.number().positive(),
});
export type CreateJournalInput = z.infer<typeof createJournalSchema>;
/* ------------------------------------------------------------------ */
/* Bill extraction (PROC-B9)                                           */
/* ------------------------------------------------------------------ */

export const billUploadSchema = z.object({
  fileContent: z.string().min(1),
  filename: z.string().min(1),
  contentType: z.string().default('application/octet-stream'),
});
export type BillUploadInput = z.infer<typeof billUploadSchema>;

export const billExtractedDraftSchema = z.object({
  vendorName: z.string().min(1).max(200),
  vendorGstin: z.string().max(15).optional(),
  billNumber: z.string().max(50).optional(),
  billDate: z.string().optional(),
  dueDate: z.string().optional(),
  subtotal: z.coerce.number().nonnegative(),
  gstAmount: z.coerce.number().nonnegative().default(0),
  tdsAmount: z.coerce.number().nonnegative().default(0),
  category: z.enum(['MATERIAL', 'LABOUR', 'EQUIPMENT', 'SUBCONTRACTOR', 'OTHER']).default('MATERIAL'),
  poNumberHint: z.string().optional(),
  confidence: z.number().min(0).max(1).default(0),
  notes: z.string().optional(),
  filename: z.string().optional(),
});
export type BillExtractedDraft = z.infer<typeof billExtractedDraftSchema>;

export const billBulkExtractResultSchema = z.object({
  drafts: z.array(billExtractedDraftSchema),
  notes: z.string().optional(),
});
export type BillBulkExtractResult = z.infer<typeof billBulkExtractResultSchema>;

export const billBulkCreateSchema = z.object({
  bills: z.array(createBillSchema).min(1).max(50),
});
export type BillBulkCreateInput = z.infer<typeof billBulkCreateSchema>;
