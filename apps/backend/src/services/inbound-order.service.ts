/**
 * Inbound customer POs → LLM extract → catalog match → Sales Order DRAFT → human confirm.
 */
import { createHash, randomUUID } from 'crypto';
import { ResourceType, type InboundOrderChannel, type InboundOrderStatus, type Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { logger } from '../config/logger';
import { ensureMailroomLinesOnAccept, ensureSalesOrderDefaultShipBy } from './inbound-mailroom.service';
import { ApiError } from '../utils/errors';
import { assertProjectAccess } from '../middleware/project-access.middleware';
import { getDefaultProjectId } from './module-gate.service';
import {
  extractText,
  callLlmForExtraction,
  callLlmForVisionExtraction,
  callLlmForReconcile,
} from './tender-extract.service';
import { resolveLlmVisionConfig } from './integration.service';
import { ocrImageToText } from './ocr.service';
import {
  buildCatalogMatchIndex,
  matchInboundLinesToCatalog,
  type CatalogMatchIndex,
  type CatalogRow,
} from './inbound-catalog-match';
import {
  loadInboundCatalogAliasMaps,
  recordInboundAliasReuseBatch,
  upsertInboundCatalogAliasesFromLines,
} from './inbound-catalog-alias.service';
import {
  chooseExtractionRoute,
  collectVisionImages,
  extractionMethodFromRoute,
  filterPoInboundAttachments,
  isImageAttachment,
  purchaseOrderAcceptedAfterAi,
  SPARSE_TEXT_CHARS,
} from './inbound-po-routing';
import { createSalesOrder, updateSalesOrderStatus } from './sales-order.service';
import {
  ensureMailroomDraftInvoiceForSalesOrder,
  isInternalPoInboxChannel,
} from './internal-po-mailroom.service';
import { resolveEffectiveRates } from './price-list.service';
import { nextSequentialNumberTx } from '../lib/id-generator';
import { isMaskedSecret } from './integration.service';
import type {
  InboundOrderExtract,
  InboundOrderLine,
  InboundOrderUploadInput,
  PatchInboundOrderInput,
  EmailInboxSettingsInput,
} from '@buildflow/shared';
import type { CancelAdvanceOpts } from './sales-order.service';

const MAX_TEXT_CHARS = 24_000;

/** Cancelling a draft SO while rebuilding must not delete the linked PO inbox row. */
const CANCEL_DRAFT_KEEP_INBOX: CancelAdvanceOpts = { removeLinkedInboundPo: false };

type AttachmentMeta = {
  filename: string;
  contentType: string;
  /** Present for upload path / in-memory worker payloads. */
  base64?: string;
};

function num(v: unknown): number {
  const n = typeof v === 'string' ? parseFloat(v) : Number(v);
  return Number.isFinite(n) ? n : 0;
}

function str(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s.length > 0 ? s : null;
}

async function resolveProject(companyId: string, userId: string, role: string) {
  const projectId = await getDefaultProjectId(companyId);
  if (!projectId) throw ApiError.forbidden('This feature is not available on your plan.');
  await assertProjectAccess(companyId, userId, role as never, projectId);
  return projectId;
}

const PO_JSON_SHAPE =
  '{\n' +
  '  "isPurchaseOrder": boolean,\n' +
  '  "customerName": string|null, "customerPhone": string|null, "customerEmail": string|null,\n' +
  '  "customerGstin": string|null, "externalPoNumber": string|null,\n' +
  '  "orderDate": "YYYY-MM-DD"|null, "expectedDelivery": "YYYY-MM-DD"|null,\n' +
  '  "notes": string|null, "confidence": number(0-1),\n' +
  '  "lines": [{"description": string, "sku": string|null, "quantity": number, ' +
  '"docQuantity": number|null, "unit": string|null, "rate": number|null}]\n' +
  '}\n';

function buildPoExtractPrompt(text: string): string {
  const truncated = text.length > MAX_TEXT_CHARS ? `${text.slice(0, MAX_TEXT_CHARS)}\n…[truncated]` : text;
  return (
    'You are the final judge: decide if this is a customer purchase order (buyer ordering goods from a distributor). ' +
    'Set isPurchaseOrder true only for real POs/indents with order lines; false for chat, receipts, supplier invoices, ads, memes, or unrelated images. ' +
    'When isPurchaseOrder is false, return {"isPurchaseOrder":false,"lines":[],"confidence":0,"notes":"NOT_A_PURCHASE_ORDER"}. ' +
    'When true, extract all lines with quantities > 0. Return STRICT JSON with this shape (null when absent):\n' +
    PO_JSON_SHAPE +
    'List every ordered item line; do not invent SKUs. Quantities must be > 0. ' +
    'Set docQuantity to the quantity printed on the document when visible.\n\n' +
    `--- PURCHASE ORDER TEXT ---\n${truncated}`
  );
}

function buildPoVisionExtractPrompt(): string {
  return (
    'You are the final judge: decide if the attached image(s) show a customer purchase order (buyer ordering from a distributor). ' +
    'Set isPurchaseOrder false for selfies, chat screenshots, product ads, random photos, or non-order documents. ' +
    'When false, return {"isPurchaseOrder":false,"lines":[],"confidence":0,"notes":"NOT_A_PURCHASE_ORDER"}. ' +
    'When true, extract every ordered line. Return STRICT JSON with this shape (null when absent):\n' +
    PO_JSON_SHAPE +
    'List every ordered item line from the document; do not invent SKUs. Quantities must be > 0. ' +
    'Set docQuantity to the quantity shown on the document for each line when readable.'
  );
}

function isValidIsoDate(v: string): boolean {
  const d = new Date(v);
  return !Number.isNaN(d.getTime()) && /^\d{4}-\d{2}-\d{2}/.test(v);
}

async function loadInboundMaterialCatalog(companyId: string): Promise<CatalogRow[]> {
  return prisma.resource.findMany({
    where: { companyId, isDeleted: false, type: ResourceType.MATERIAL },
    select: {
      id: true,
      name: true,
      sku: true,
      itemCode: true,
      barcode: true,
      unit: true,
      rate: true,
      gstRate: true,
    },
  }) as Promise<CatalogRow[]>;
}

function applyCatalogAndValidation(
  parsed: Record<string, unknown>,
  resources: CatalogRow[],
  aliases?: Awaited<ReturnType<typeof loadInboundCatalogAliasMaps>>,
  customerId?: string | null,
  catalogIndex?: CatalogMatchIndex,
  companyId?: string,
): InboundOrderExtract {
  const extract = asExtract(parsed);
  const validationWarnings: string[] = [];
  if (extract.orderDate && !isValidIsoDate(extract.orderDate)) {
    validationWarnings.push('orderDate could not be validated');
  }
  if (extract.expectedDelivery && !isValidIsoDate(extract.expectedDelivery)) {
    validationWarnings.push('expectedDelivery could not be validated');
  }

  const index = catalogIndex ?? buildCatalogMatchIndex(resources);
  const { results: matchResults } = matchInboundLinesToCatalog(
    extract.lines,
    resources,
    aliases,
    customerId,
    index,
    { suggestions: 'when_needed' },
  );
  if (companyId) {
    void recordInboundAliasReuseBatch(
      companyId,
      matchResults.map((m) => m.matchedAliasId),
    ).catch((e) => {
      logger.warn('inbound catalog alias reuse telemetry failed', {
        error: String(e),
        companyId,
      });
    });
  }
  extract.lines = extract.lines.map((line: InboundOrderLine, lineIndex: number) => {
    const match = matchResults[lineIndex]!;
    const catalog = match.resourceId ? index.idToRow.get(match.resourceId) ?? null : null;
    const docQty = line.docQuantity;
    const quantityMismatch =
      docQty != null && docQty > 0 && Math.abs(docQty - line.quantity) > 0.001;
    return {
      ...line,
      resourceId: match.resourceId,
      resourceName: match.resourceName,
      confidence: match.confidence,
      unmatchedReason: match.unmatchedReason,
      matchMethod: match.matchMethod ?? null,
      catalogCandidates: match.catalogCandidates,
      quantityMismatch: quantityMismatch || undefined,
      unit: line.unit || catalog?.unit || line.unit,
      rate: line.rate && line.rate > 0 ? line.rate : catalog ? Number(catalog.rate) : line.rate,
      gstRate: line.gstRate ?? (catalog ? Number(catalog.gstRate) : null),
      keep: true,
    };
  });

  const existingMeta = (parsed.extractionMeta ?? {}) as Record<string, unknown>;
  extract.extractionMeta = {
    method: (existingMeta.method as 'text' | 'vision' | 'vision+text') ?? 'text',
    visionModel: existingMeta.visionModel ? String(existingMeta.visionModel) : undefined,
    reconcileUsed: Boolean(existingMeta.reconcileUsed),
    validationWarnings: validationWarnings.length ? validationWarnings : undefined,
  };
  return extract;
}

async function reconcileAmbiguousLines(
  companyId: string,
  extract: InboundOrderExtract,
  resources: CatalogRow[],
): Promise<InboundOrderExtract> {
  const ambiguous: Array<{
    index: number;
    line: InboundOrderLine;
    candidateIds: Set<string>;
  }> = [];

  extract.lines.forEach((line, index) => {
    if (line.resourceId || line.keep === false) return;
    const candidates = line.catalogCandidates ?? [];
    if (candidates.length === 0) return;
    ambiguous.push({ index, line, candidateIds: new Set(candidates.map((c) => c.id)) });
  });

  if (ambiguous.length === 0) return extract;

  const raw = await callLlmForReconcile(companyId, {
    externalPoNumber: extract.externalPoNumber,
    lines: ambiguous.map(({ index, line }) => ({
      index,
      description: line.description,
      sku: line.sku ?? null,
      quantity: line.quantity,
      candidates: (line.catalogCandidates ?? []).map((c) => ({ id: c.id, name: c.name })),
    })),
  });
  if (!raw) return extract;

  let parsed: { lines?: Array<{ index?: number; resourceId?: string | null }> };
  try {
    parsed = JSON.parse(raw) as typeof parsed;
  } catch {
    return extract;
  }

  const lines = [...extract.lines];
  for (const row of parsed.lines ?? []) {
    const idx = row.index;
    const rid = row.resourceId;
    if (idx == null || !rid) continue;
    const amb = ambiguous.find((a) => a.index === idx);
    if (!amb || !amb.candidateIds.has(rid)) continue;
    const resource = resources.find((r) => r.id === rid);
    if (!resource) continue;
    const prev = lines[idx];
    if (!prev) continue;
    lines[idx] = {
      ...prev,
      resourceId: rid,
      resourceName: resource.name,
      unmatchedReason: null,
      confidence: prev.confidence ?? 0.85,
      unit: prev.unit || resource.unit,
      rate: prev.rate && prev.rate > 0 ? prev.rate : Number(resource.rate),
      gstRate: prev.gstRate ?? Number(resource.gstRate),
      keep: true,
    };
  }

  return {
    ...extract,
    lines,
    extractionMeta: {
      ...extract.extractionMeta,
      method: extract.extractionMeta?.method ?? 'text',
      reconcileUsed: true,
    },
  };
}

async function resolveCustomer(companyId: string, extract: InboundOrderExtract) {
  if (extract.customerId) {
    const c = await prisma.customer.findFirst({
      where: { id: extract.customerId, companyId },
      select: { id: true, name: true },
    });
    if (c) return c;
  }
  if (extract.customerGstin) {
    const c = await prisma.customer.findFirst({
      where: { companyId, gstin: extract.customerGstin },
      select: { id: true, name: true },
    });
    if (c) return c;
  }
  if (extract.customerPhone) {
    const digits = extract.customerPhone.replace(/\D/g, '');
    const variants = [extract.customerPhone, digits, `+${digits}`, `+91${digits.slice(-10)}`];
    const c = await prisma.customer.findFirst({
      where: { companyId, phone: { in: variants } },
      select: { id: true, name: true },
    });
    if (c) return c;
  }
  if (extract.customerName) {
    const c = await prisma.customer.findFirst({
      where: { companyId, name: { equals: extract.customerName, mode: 'insensitive' } },
      select: { id: true, name: true },
    });
    if (c) return c;
  }
  return null;
}

function parseDate(v: string | null | undefined): Date | undefined {
  if (!v) return undefined;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

function sourceForChannel(channel: InboundOrderChannel): 'WHATSAPP' | 'EMAIL' | 'UPLOAD' {
  if (channel === 'WHATSAPP') return 'WHATSAPP';
  if (channel === 'EMAIL') return 'EMAIL';
  return 'UPLOAD';
}

async function textFromAttachments(attachments: AttachmentMeta[], fallbackText: string | null): Promise<string> {
  const chunks: string[] = [];
  if (fallbackText?.trim()) chunks.push(fallbackText.trim());

  for (const att of attachments) {
    if (!att.base64) continue;
    const isImage = isImageAttachment(att);
    try {
      if (isImage) {
        const ocr = await ocrImageToText(Buffer.from(att.base64, 'base64'));
        if (ocr.trim()) chunks.push(ocr.trim());
      } else {
        const text = await extractText(att.base64, att.contentType, att.filename);
        if (text.trim()) chunks.push(text.trim());
      }
    } catch (err) {
      logger.warn('Inbound attachment extract failed', { filename: att.filename, error: String(err) });
    }
  }
  return chunks.join('\n\n');
}

function asExtract(raw: unknown): InboundOrderExtract {
  const parsed = (raw ?? {}) as Record<string, unknown>;
  const rawLines = Array.isArray(parsed.lines) ? (parsed.lines as Array<Record<string, unknown>>) : [];
  const lines: InboundOrderLine[] = [];
  for (const row of rawLines) {
    const description = str(row.description);
    if (!description) continue;
    const quantity = num(row.quantity);
    if (quantity <= 0) continue;
    const docQuantity =
      row.docQuantity == null || row.docQuantity === '' ? null : num(row.docQuantity);
    lines.push({
      description,
      sku: str(row.sku),
      quantity,
      docQuantity: docQuantity && docQuantity > 0 ? docQuantity : null,
      unit: str(row.unit),
      rate: row.rate == null || row.rate === '' ? null : num(row.rate),
      gstRate: row.gstRate == null || row.gstRate === '' ? null : num(row.gstRate),
      resourceId: str(row.resourceId),
      resourceName: str(row.resourceName),
      confidence: row.confidence == null ? null : num(row.confidence),
      unmatchedReason: str(row.unmatchedReason),
      lineNotes: str(row.lineNotes),
      keep: row.keep === false ? false : true,
    });
  }
  const metaRaw = parsed.extractionMeta;
  const extractionMeta =
    metaRaw && typeof metaRaw === 'object' && !Array.isArray(metaRaw)
      ? (metaRaw as InboundOrderExtract['extractionMeta'])
      : undefined;

  const isPurchaseOrder =
    parsed.isPurchaseOrder === true
      ? true
      : parsed.isPurchaseOrder === false
        ? false
        : undefined;

  return {
    customerName: str(parsed.customerName),
    customerPhone: str(parsed.customerPhone),
    customerEmail: str(parsed.customerEmail),
    customerGstin: str(parsed.customerGstin),
    customerId: str(parsed.customerId),
    externalPoNumber: str(parsed.externalPoNumber),
    orderDate: str(parsed.orderDate),
    expectedDelivery: str(parsed.expectedDelivery),
    notes: str(parsed.notes),
    isPurchaseOrder,
    confidence: num(parsed.confidence),
    lines,
    extractionMeta,
  };
}

async function rebuildDraftSalesOrder(
  companyId: string,
  userId: string,
  role: string,
  channel: InboundOrderChannel,
  extract: InboundOrderExtract,
  existingSalesOrderId: string | null,
) {
  const kept: InboundOrderLine[] = extract.lines.filter(
    (l: InboundOrderLine) => l.keep !== false && Boolean(l.resourceId),
  );
  if (kept.length === 0) {
    if (existingSalesOrderId) {
      await updateSalesOrderStatus(companyId, userId, role, existingSalesOrderId, 'cancel', CANCEL_DRAFT_KEEP_INBOX).catch(
        () => undefined,
      );
    }
    return null;
  }

  const customer = await resolveCustomer(companyId, extract);
  const customerName =
    customer?.name ||
    extract.customerName ||
    (extract.customerPhone ? `WhatsApp ${extract.customerPhone}` : null) ||
    'Unknown customer';

  const noteParts = [
    extract.externalPoNumber ? `Customer PO: ${extract.externalPoNumber}` : null,
    extract.notes,
    `Source: inbound ${channel.toLowerCase()}`,
  ].filter(Boolean);

  const so = await createSalesOrder(
    companyId,
    userId,
    role,
    {
      customerId: customer?.id,
      customerName,
      orderDate: parseDate(extract.orderDate) ?? new Date(),
      expectedDelivery: parseDate(extract.expectedDelivery),
      notes: noteParts.join('\n') || undefined,
      lines: kept.map((l: InboundOrderLine) => ({
        resourceId: l.resourceId!,
        quantity: l.quantity,
        unit: (l.unit && l.unit.trim()) || 'nos',
        rate: l.rate && l.rate > 0 ? l.rate : 0,
        gstRate: l.gstRate && l.gstRate > 0 ? l.gstRate : undefined,
      })),
    },
    { source: sourceForChannel(channel), initialStatus: 'DRAFT' },
  );

  if (existingSalesOrderId && existingSalesOrderId !== so.id) {
    await updateSalesOrderStatus(companyId, userId, role, existingSalesOrderId, 'cancel', CANCEL_DRAFT_KEEP_INBOX).catch(
      () => undefined,
    );
  }

  return so.id;
}

function roundInboundMoney(n: number) {
  return Math.round(n * 100) / 100;
}

async function resolveInboundDraftProjectId(companyId: string, userId: string, role: string) {
  const projectId = await getDefaultProjectId(companyId);
  if (!projectId) {
    throw ApiError.badRequest('Default inventory project is not configured for this company');
  }
  await assertProjectAccess(companyId, userId, role as never, projectId);
  return projectId;
}

/** Draft SO rebuild — all writes use the caller's transaction (accept/reject lock holder). */
async function rebuildDraftSalesOrderInTx(
  tx: InboundTx,
  companyId: string,
  userId: string,
  role: string,
  channel: InboundOrderChannel,
  extract: InboundOrderExtract,
  existingSalesOrderId: string | null,
): Promise<string | null> {
  const kept: InboundOrderLine[] = extract.lines.filter(
    (l: InboundOrderLine) => l.keep !== false && Boolean(l.resourceId),
  );
  if (kept.length === 0) {
    if (existingSalesOrderId) {
      await tx.salesOrder.updateMany({
        where: { id: existingSalesOrderId, companyId, status: 'DRAFT' },
        data: { status: 'CANCELLED' },
      });
    }
    return null;
  }

  const projectId = await resolveInboundDraftProjectId(companyId, userId, role);
  const customer = await resolveCustomer(companyId, extract);
  const customerName =
    customer?.name ||
    extract.customerName ||
    (extract.customerPhone ? `WhatsApp ${extract.customerPhone}` : null) ||
    'Unknown customer';

  const resources = await tx.resource.findMany({
    where: { id: { in: kept.map((l) => l.resourceId!) }, companyId },
    select: { id: true, name: true, unit: true },
  });
  const byId = new Map(resources.map((r) => [r.id, r]));
  const effectiveRates = await resolveEffectiveRates(
    companyId,
    customer?.id ?? extract.customerId ?? null,
    kept.filter((l) => !l.rate || l.rate <= 0).map((l) => l.resourceId!),
  );

  let subtotal = 0;
  let gstAmount = 0;
  const lineRows = kept.map((l: InboundOrderLine) => {
    const r = byId.get(l.resourceId!);
    if (!r) {
      throw ApiError.badRequest(`Unknown catalog item for line "${l.description}"`);
    }
    const rate = l.rate && l.rate > 0 ? l.rate : effectiveRates.get(l.resourceId!) ?? 0;
    const quantity = Number(l.quantity);
    const amount = roundInboundMoney(quantity * rate);
    const gstRate = l.gstRate && l.gstRate > 0 ? l.gstRate : 18;
    subtotal += amount;
    gstAmount += roundInboundMoney(amount * (gstRate / 100));
    return {
      id: randomUUID(),
      resourceId: l.resourceId!,
      itemName: r.name,
      unit: (l.unit && l.unit.trim()) || r.unit,
      quantity,
      rate,
      amount,
      gstRate,
      deliveredQty: 0,
    };
  });
  const total = roundInboundMoney(subtotal + gstAmount);
  const noteParts = [
    extract.externalPoNumber ? `Customer PO: ${extract.externalPoNumber}` : null,
    extract.notes,
    `Source: inbound ${channel.toLowerCase()}`,
  ].filter(Boolean);

  const so = await tx.salesOrder.create({
    data: {
      id: randomUUID(),
      companyId,
      projectId,
      soNumber: await nextSequentialNumberTx(tx, companyId, 'so'),
      customerId: customer?.id ?? extract.customerId ?? null,
      customerName,
      status: 'DRAFT',
      source: sourceForChannel(channel),
      orderDate: parseDate(extract.orderDate) ?? new Date(),
      expectedDelivery: parseDate(extract.expectedDelivery),
      notes: noteParts.join('\n') || null,
      subtotal,
      gstAmount,
      total,
      createdBy: userId,
      lines: { create: lineRows },
    },
    select: { id: true },
  });

  if (existingSalesOrderId && existingSalesOrderId !== so.id) {
    await tx.salesOrder.updateMany({
      where: { id: existingSalesOrderId, companyId, status: 'DRAFT' },
      data: { status: 'CANCELLED' },
    });
  }

  return so.id;
}

export type IngestInboundInput = {
  companyId: string;
  channel: InboundOrderChannel;
  externalId: string;
  fromAddress?: string | null;
  fromPhone?: string | null;
  subject?: string | null;
  receivedAt?: Date;
  rawText?: string | null;
  attachments?: AttachmentMeta[];
  /** System / worker path uses a company owner when no staff user. */
  actorUserId?: string;
  actorRole?: string;
};

/** Drop a prior ingest so the same idempotency key can be processed again (manual uploads). */
async function discardInboundForReingest(
  existing: { id: string; salesOrderId: string | null },
  companyId: string,
  actorUserId?: string,
  actorRole?: string,
): Promise<void> {
  if (existing.salesOrderId && actorUserId) {
    const so = await prisma.salesOrder.findFirst({
      where: { id: existing.salesOrderId, companyId },
      select: { status: true },
    });
    if (so?.status === 'DRAFT') {
      await updateSalesOrderStatus(
        companyId,
        actorUserId,
        actorRole ?? 'OWNER',
        existing.salesOrderId,
        'cancel',
        CANCEL_DRAFT_KEEP_INBOX,
      ).catch(() => undefined);
    }
  }
  await prisma.inboundOrderMessage.delete({ where: { id: existing.id } });
}

export async function ingestInboundMessage(input: IngestInboundInput) {
  const attachments = filterPoInboundAttachments(input.attachments ?? []);
  if (attachments.length === 0) {
    if (input.channel === 'UPLOAD') {
      throw ApiError.badRequest('Upload a PO PDF, image, or Excel file');
    }
    return null;
  }

  const existing = await prisma.inboundOrderMessage.findUnique({
    where: {
      companyId_channel_externalId: {
        companyId: input.companyId,
        channel: input.channel,
        externalId: input.externalId,
      },
    },
  });
  if (existing) {
    if (input.channel === 'UPLOAD') {
      await discardInboundForReingest(existing, input.companyId, input.actorUserId, input.actorRole);
    } else if (existing.status === 'REJECTED' || existing.status === 'FAILED') {
      await discardInboundForReingest(existing, input.companyId, input.actorUserId, input.actorRole);
    } else {
      return existing;
    }
  }

  const row = await prisma.inboundOrderMessage.create({
    data: {
      id: randomUUID(),
      companyId: input.companyId,
      channel: input.channel,
      externalId: input.externalId,
      fromAddress: input.fromAddress ?? null,
      fromPhone: input.fromPhone ?? null,
      subject: input.subject ?? null,
      receivedAt: input.receivedAt ?? new Date(),
      rawText: input.rawText ?? null,
      attachments: attachments.map(({ filename, contentType }) => ({ filename, contentType })) as Prisma.InputJsonValue,
      status: 'RECEIVED',
      updatedAt: new Date(),
    },
  });

  return processInboundMessage(row.id, {
    attachmentsWithContent: attachments,
    actorUserId: input.actorUserId,
    actorRole: input.actorRole,
  });
}

export async function processInboundMessage(
  id: string,
  opts?: {
    attachmentsWithContent?: AttachmentMeta[];
    actorUserId?: string;
    actorRole?: string;
  },
) {
  const msg = await prisma.inboundOrderMessage.findUnique({ where: { id } });
  if (!msg) throw ApiError.notFound('Inbound message not found');

  await prisma.inboundOrderMessage.update({
    where: { id },
    data: { status: 'EXTRACTING', errorNotes: null },
  });

  try {
    const attachments = opts?.attachmentsWithContent ?? [];
    const text = await textFromAttachments(attachments, msg.rawText);
    let visionImages = collectVisionImages(attachments);
    if (visionImages.length === 0) {
      const att = attachments.find((a) => a.base64);
      if (att?.base64) {
        const { prepareInboundUploadForLlm } = await import('./inbound-document-llm.util');
        const prep = await prepareInboundUploadForLlm(att.base64, att.filename, att.contentType);
        visionImages = prep.visionImages;
      }
    }
    if (!text.trim() && visionImages.length === 0) {
      return prisma.inboundOrderMessage.update({
        where: { id },
        data: {
          status: 'FAILED',
          errorNotes: 'No extractable text or image found in this file.',
          rawText: null,
        },
      });
    }

    let route = chooseExtractionRoute(attachments, text.trim().length).route;
    if (visionImages.length > 0 && (route === 'text' || text.trim().length < SPARSE_TEXT_CHARS)) {
      route = 'vision';
    }
    const supplementalText = text.trim();
    let extractionMethod = extractionMethodFromRoute(route, route === 'vision' && supplementalText.length > 0);
    let visionModel: string | undefined;

    const runTextExtract = () => callLlmForExtraction(msg.companyId, buildPoExtractPrompt(text));
    const runVisionExtract = () =>
      callLlmForVisionExtraction(msg.companyId, {
        prompt: buildPoVisionExtractPrompt(),
        images: visionImages,
        supplementalText: supplementalText || undefined,
      });

    let llmRaw =
      route === 'vision' && visionImages.length > 0 ? await runVisionExtract() : await runTextExtract();

    if (!llmRaw && route === 'vision' && visionImages.length > 0) {
      llmRaw = await runTextExtract();
      extractionMethod = 'text';
    }

    const visionCfg = await resolveLlmVisionConfig(msg.companyId);
    if (route === 'vision') visionModel = visionCfg?.visionModel;

    if (!llmRaw) {
      return prisma.inboundOrderMessage.update({
        where: { id },
        data: {
          status: 'FAILED',
          errorNotes:
            'AI extraction is not configured. Set up LLM in Settings → Integrations, or map lines manually after upload.',
          rawText: msg.rawText ?? text.slice(0, 20_000),
        },
      });
    }

    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(llmRaw) as Record<string, unknown>;
    } catch {
      return prisma.inboundOrderMessage.update({
        where: { id },
        data: { status: 'FAILED', errorNotes: 'Failed to parse AI extraction result.' },
      });
    }

    parsed.extractionMeta = {
      method: extractionMethod,
      visionModel,
      reconcileUsed: false,
    };

    let tempExtract = asExtract(parsed);
    if (
      tempExtract.lines.length === 0 &&
      visionImages.length > 0 &&
      extractionMethod === 'text'
    ) {
      const visionRetry = await runVisionExtract();
      if (visionRetry) {
        try {
          parsed = JSON.parse(visionRetry) as Record<string, unknown>;
          extractionMethod = extractionMethodFromRoute('vision', supplementalText.length > 0);
          parsed.extractionMeta = { method: extractionMethod, visionModel, reconcileUsed: false };
          tempExtract = asExtract(parsed);
        } catch {
          // keep prior parse
        }
      }
    }

    if (msg.fromPhone && !tempExtract.customerPhone) tempExtract.customerPhone = msg.fromPhone;
    if (msg.fromAddress && !tempExtract.customerEmail) tempExtract.customerEmail = msg.fromAddress;
    const customerEarly = await resolveCustomer(msg.companyId, tempExtract);
    const customerIdEarly = customerEarly?.id ?? null;

    const catalogFetchStart = performance.now();
    const [resources, aliases] = await Promise.all([
      prisma.resource.findMany({
        where: { companyId: msg.companyId, isDeleted: false, type: ResourceType.MATERIAL },
        select: {
          id: true,
          name: true,
          sku: true,
          itemCode: true,
          barcode: true,
          unit: true,
          rate: true,
          gstRate: true,
        },
      }),
      loadInboundCatalogAliasMaps(msg.companyId, customerIdEarly),
    ]);
    const catalogFetchMs = performance.now() - catalogFetchStart;

    const indexBuildStart = performance.now();
    const catalogIndex = buildCatalogMatchIndex(resources as CatalogRow[]);
    const indexBuildMs = performance.now() - indexBuildStart;

    const matchBatchStart = performance.now();
    let extract = applyCatalogAndValidation(
      parsed,
      resources as CatalogRow[],
      aliases,
      customerIdEarly,
      catalogIndex,
      msg.companyId,
    );
    const matchBatchMs = performance.now() - matchBatchStart;

    logger.info('inbound catalog match batch', {
      companyId: msg.companyId,
      inboundMessageId: id,
      catalogRows: resources.length,
      aliasKeys:
        aliases.companyByDescription.size +
        aliases.companyBySku.size +
        aliases.customerByDescription.size +
        aliases.customerBySku.size,
      lineCount: extract.lines.length,
      catalogFetchMs: Math.round(catalogFetchMs),
      indexBuildMs: Math.round(indexBuildMs),
      matchBatchMs: Math.round(matchBatchMs),
    });
    extract = await reconcileAmbiguousLines(msg.companyId, extract, resources as CatalogRow[]);

    if (customerEarly) {
      extract.customerId = customerEarly.id;
      extract.customerName = extract.customerName || customerEarly.name;
    }

    if (!purchaseOrderAcceptedAfterAi(extract)) {
      if (msg.channel === 'UPLOAD') {
        return prisma.inboundOrderMessage.update({
          where: { id },
          data: {
            status: 'FAILED',
            errorNotes: 'This file does not look like a customer purchase order.',
            extractJson: extract as unknown as Prisma.InputJsonValue,
            rawText: msg.rawText ?? text.slice(0, 20_000),
          },
        });
      }
      await prisma.inboundOrderMessage.delete({ where: { id } });
      logger.info('Inbound discarded — extraction is not a purchase order', {
        companyId: msg.companyId,
        channel: msg.channel,
        id,
      });
      return null;
    }

    let actorUserId = opts?.actorUserId;
    let actorRole = opts?.actorRole ?? 'OWNER';
    if (!actorUserId) {
      const owner = await prisma.user.findFirst({
        where: { companyId: msg.companyId, role: 'OWNER', isActive: true },
        select: { id: true, role: true },
      });
      if (!owner) {
        return prisma.inboundOrderMessage.update({
          where: { id },
          data: {
            status: 'FAILED',
            errorNotes: 'No active owner to attach draft sales order.',
            extractJson: extract as unknown as Prisma.InputJsonValue,
            rawText: msg.rawText ?? text.slice(0, 20_000),
          },
        });
      }
      actorUserId = owner.id;
      actorRole = owner.role;
    }

    const salesOrderId = await rebuildDraftSalesOrder(
      msg.companyId,
      actorUserId,
      actorRole,
      msg.channel,
      extract,
      msg.salesOrderId,
    );

    return prisma.inboundOrderMessage.update({
      where: { id },
      data: {
        status: 'NEEDS_REVIEW',
        extractJson: extract as unknown as Prisma.InputJsonValue,
        salesOrderId,
        rawText: msg.rawText ?? text.slice(0, 20_000),
        errorNotes: null,
      },
      include: { salesOrder: { include: { lines: true } } },
    });
  } catch (err) {
    logger.error('Inbound PO processing failed', { id, error: String(err) });
    return prisma.inboundOrderMessage.update({
      where: { id },
      data: { status: 'FAILED', errorNotes: inboundProcessingErrorMessage(err) },
    });
  }
}

export async function uploadInboundOrder(
  companyId: string,
  userId: string,
  role: string,
  input: InboundOrderUploadInput,
) {
  await resolveProject(companyId, userId, role);
  const hash = createHash('sha256')
    .update(input.fileContent)
    .update(input.filename)
    .digest('hex')
    .slice(0, 40);
  const row = await ingestInboundMessage({
    companyId,
    channel: 'UPLOAD',
    externalId: `upload-${hash}`,
    fromAddress: input.fromAddress ?? null,
    fromPhone: input.fromPhone ?? null,
    subject: input.subject ?? input.filename,
    rawText: input.rawText ?? null,
    attachments: [
      {
        filename: input.filename,
        contentType: input.contentType || 'application/octet-stream',
        base64: input.fileContent,
      },
    ],
    actorUserId: userId,
    actorRole: role,
  });
  if (!row) {
    throw ApiError.badRequest('Upload a PO PDF, image, or Excel file');
  }
  return row;
}

export async function listInboundOrders(
  companyId: string,
  userId: string,
  role: string,
  query: { status?: InboundOrderStatus; channel?: InboundOrderChannel; limit?: number },
) {
  await resolveProject(companyId, userId, role);
  return prisma.inboundOrderMessage.findMany({
    where: {
      companyId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.channel ? { channel: query.channel } : {}),
    },
    orderBy: { receivedAt: 'desc' },
    take: query.limit ?? 50,
    include: {
      salesOrder: { select: { id: true, soNumber: true, status: true, customerName: true, total: true } },
    },
  });
}

export async function getInboundOrder(companyId: string, userId: string, role: string, id: string) {
  await resolveProject(companyId, userId, role);
  const row = await prisma.inboundOrderMessage.findFirst({
    where: { id, companyId },
    include: { salesOrder: { include: { lines: true } } },
  });
  if (!row) throw ApiError.notFound('Inbound message not found');
  return row;
}

export async function patchInboundOrder(
  companyId: string,
  userId: string,
  role: string,
  id: string,
  input: PatchInboundOrderInput,
) {
  await resolveProject(companyId, userId, role);
  const msg = await prisma.inboundOrderMessage.findFirst({ where: { id, companyId } });
  if (!msg) throw ApiError.notFound('Inbound message not found');
  if (msg.status === 'ACCEPTED' || msg.status === 'REJECTED') {
    throw ApiError.badRequest('This inbound order can no longer be edited');
  }

  const prevJson = msg.extractJson as Record<string, unknown> | null;
  const extract: InboundOrderExtract = {
    customerName: input.customerName ?? null,
    customerPhone: input.customerPhone ?? null,
    customerEmail: input.customerEmail ?? null,
    customerGstin: input.customerGstin ?? null,
    customerId: input.customerId ?? null,
    externalPoNumber: input.externalPoNumber ?? null,
    orderDate: input.orderDate ?? null,
    expectedDelivery: input.expectedDelivery ?? null,
    notes: input.notes ?? null,
    confidence: num(prevJson?.confidence),
    lines: input.lines,
    extractionMeta: prevJson?.extractionMeta as InboundOrderExtract['extractionMeta'],
  };

  for (const line of extract.lines) {
    if (line.keep === false) continue;
    if (!line.resourceId) continue;
    const r = await prisma.resource.findFirst({
      where: { id: line.resourceId, companyId, isDeleted: false },
      select: { id: true, name: true },
    });
    if (!r) throw ApiError.badRequest(`Unknown catalog item for line "${line.description}"`);
    line.resourceName = r.name;
  }

  const salesOrderId = await rebuildDraftSalesOrder(
    companyId,
    userId,
    role,
    msg.channel,
    extract,
    msg.salesOrderId,
  );

  const [catalogResources, aliasLookup] = await Promise.all([
    loadInboundMaterialCatalog(companyId),
    loadInboundCatalogAliasMaps(companyId, extract.customerId),
  ]);
  await upsertInboundCatalogAliasesFromLines(companyId, extract.lines, {
    customerId: extract.customerId,
    userId,
    learnMode: 'PATCH',
    catalogResources,
    aliasLookup,
  }).catch((e) => {
    logger.warn('inbound catalog alias upsert failed on patch', { error: String(e), companyId });
  });

  return prisma.inboundOrderMessage.update({
    where: { id },
    data: {
      status: 'NEEDS_REVIEW',
      extractJson: extract as unknown as Prisma.InputJsonValue,
      salesOrderId,
      errorNotes: null,
    },
    include: { salesOrder: { include: { lines: true } } },
  });
}

const INBOUND_TERMINAL_STATUSES: InboundOrderStatus[] = ['ACCEPTED', 'REJECTED'];

type InboundTx = Prisma.TransactionClient;

type LockedInboundRow = {
  id: string;
  status: InboundOrderStatus;
  salesOrderId: string | null;
  receivedAt: Date;
  extractJson: unknown;
  channel: InboundOrderChannel;
};

/** Row lock for accept/reject — serializes terminal inbound transitions on one PO. */
async function lockInboundMessageRow(
  tx: InboundTx,
  companyId: string,
  id: string,
): Promise<LockedInboundRow> {
  const rows = await tx.$queryRaw<LockedInboundRow[]>`
    SELECT
      id,
      status,
      sales_order_id AS "salesOrderId",
      received_at AS "receivedAt",
      extract_json AS "extractJson",
      channel
    FROM inbound_order_messages
    WHERE id = ${id}::uuid AND company_id = ${companyId}::uuid
    FOR UPDATE
  `;
  if (!rows[0]) throw ApiError.notFound('Inbound message not found');
  return rows[0];
}

async function loadInboundWithSalesOrderTx(tx: InboundTx, companyId: string, id: string) {
  return tx.inboundOrderMessage.findFirstOrThrow({
    where: { id, companyId },
    include: { salesOrder: { include: { lines: true } } },
  });
}

async function finalizeInboundAcceptTx(
  tx: InboundTx,
  companyId: string,
  id: string,
  data: { salesOrderId: string; extractJson: Prisma.InputJsonValue },
) {
  const updated = await tx.inboundOrderMessage.updateMany({
    where: {
      id,
      companyId,
      status: { notIn: INBOUND_TERMINAL_STATUSES },
    },
    data: {
      status: 'ACCEPTED',
      salesOrderId: data.salesOrderId,
      extractJson: data.extractJson,
    },
  });
  if (updated.count === 1) {
    return loadInboundWithSalesOrderTx(tx, companyId, id);
  }
  const current = await tx.inboundOrderMessage.findFirst({
    where: { id, companyId },
    include: { salesOrder: { include: { lines: true } } },
  });
  if (!current) throw ApiError.notFound('Inbound order not found');
  if (current.status === 'ACCEPTED') return current;
  if (current.status === 'REJECTED') throw ApiError.badRequest('Inbound order was rejected');
  throw ApiError.conflict('Customer PO status changed while confirming. Refresh and retry.');
}

async function confirmDraftSalesOrderInTx(
  tx: InboundTx,
  companyId: string,
  salesOrderId: string,
): Promise<void> {
  const confirmed = await tx.salesOrder.updateMany({
    where: { id: salesOrderId, companyId, status: 'DRAFT' },
    data: { status: 'CONFIRMED' },
  });
  if (confirmed.count === 1) return;
  const linked = await tx.salesOrder.findFirst({
    where: { id: salesOrderId, companyId },
    select: { status: true },
  });
  if (linked?.status === 'CONFIRMED') return;
  throw ApiError.conflict('Sales order changed during accept; refresh and retry.');
}

export async function acceptInboundOrder(companyId: string, userId: string, role: string, id: string) {
  const preview = await getInboundOrder(companyId, userId, role, id);
  if (preview.status === 'ACCEPTED') return preview;
  if (preview.status === 'REJECTED') throw ApiError.badRequest('Inbound order was rejected');

  const extract = asExtract(preview.extractJson);
  const kept: InboundOrderLine[] = extract.lines.filter((l: InboundOrderLine) => l.keep !== false);
  if (kept.length === 0) throw ApiError.badRequest('Add at least one line before confirming');
  const unmapped = kept.filter((l: InboundOrderLine) => !l.resourceId);
  if (unmapped.length > 0) {
    throw ApiError.badRequest(
      `Map catalog items for: ${unmapped
        .slice(0, 3)
        .map((l: InboundOrderLine) => l.description)
        .join(', ')}`,
    );
  }

  let txResult: {
    accepted: Awaited<ReturnType<typeof loadInboundWithSalesOrderTx>>;
    salesOrderId: string;
    receivedAt: Date;
    linkedAlreadyConfirmed: boolean;
  };

  txResult = await prisma.$transaction(
      async (tx) => {
        const locked = await lockInboundMessageRow(tx, companyId, id);
        if (locked.status === 'ACCEPTED') {
          const accepted = await loadInboundWithSalesOrderTx(tx, companyId, id);
          return {
            accepted,
            salesOrderId: accepted.salesOrderId!,
            receivedAt: locked.receivedAt,
            linkedAlreadyConfirmed: true,
          };
        }
        if (locked.status === 'REJECTED') {
          throw ApiError.badRequest('Inbound order was rejected');
        }

        let salesOrderId = locked.salesOrderId;
        if (!salesOrderId) {
          const created = await rebuildDraftSalesOrderInTx(
            tx,
            companyId,
            userId,
            role,
            locked.channel,
            extract,
            null,
          );
          if (!created) throw ApiError.badRequest('Could not build draft sales order');
          salesOrderId = created;
        } else {
          const linkedSo = await tx.salesOrder.findFirst({
            where: { id: salesOrderId, companyId },
            select: { status: true },
          });
          if (linkedSo?.status !== 'DRAFT' && linkedSo?.status !== 'CONFIRMED') {
            const rebuilt = await rebuildDraftSalesOrderInTx(
              tx,
              companyId,
              userId,
              role,
              locked.channel,
              extract,
              salesOrderId,
            );
            if (!rebuilt) throw ApiError.badRequest('Could not build draft sales order');
            salesOrderId = rebuilt;
          }
        }

        const linkedSo = await tx.salesOrder.findFirst({
          where: { id: salesOrderId, companyId },
          select: { status: true },
        });
        const linkedAlreadyConfirmed = linkedSo?.status === 'CONFIRMED';
        if (!linkedAlreadyConfirmed) {
          await confirmDraftSalesOrderInTx(tx, companyId, salesOrderId);
        }

        const accepted = await finalizeInboundAcceptTx(tx, companyId, id, {
          salesOrderId,
          extractJson: extract as unknown as Prisma.InputJsonValue,
        });
        return { accepted, salesOrderId, receivedAt: locked.receivedAt, linkedAlreadyConfirmed };
      },
      { maxWait: 15_000, timeout: 15_000 },
    );

  if (!txResult.linkedAlreadyConfirmed) {
    await ensureSalesOrderDefaultShipBy(companyId, txResult.salesOrderId, txResult.receivedAt);
  }
  await ensureMailroomLinesOnAccept(companyId, txResult.salesOrderId, txResult.receivedAt);
  if (isInternalPoInboxChannel(txResult.accepted.channel)) {
    await ensureMailroomDraftInvoiceForSalesOrder(companyId, txResult.salesOrderId);
  }
  await upsertInboundCatalogAliasesFromLines(companyId, extract.lines, {
    customerId: extract.customerId,
    userId,
    learnMode: 'ACCEPT',
  }).catch((e) => {
    logger.warn('inbound catalog alias upsert failed on accept', { error: String(e), companyId });
  });

  return txResult.accepted;
}

function inboundProcessingErrorMessage(err: unknown): string {
  const raw = String(err);
  if (raw.includes('inbound_catalog_aliases') && raw.includes('does not exist')) {
    return 'Database migration required: inbound_catalog_aliases table is missing. Run prisma migrate deploy on the server.';
  }
  if (raw.includes('PrismaClientKnownRequestError')) {
    return 'PO processing failed due to a server database error. Check server logs or retry after deploy.';
  }
  return raw.length > 500 ? `${raw.slice(0, 500)}…` : raw;
}

/** Cancel draft SO linked to a customer PO without removing the inbox row (inbound service owns that). */
async function cancelDraftSalesOrderLinkedToInbound(
  companyId: string,
  salesOrderId: string | null | undefined,
): Promise<void> {
  if (!salesOrderId) return;
  await prisma.salesOrder.updateMany({
    where: { id: salesOrderId, companyId, status: 'DRAFT' },
    data: { status: 'CANCELLED' },
  });
}

export async function rejectInboundOrder(companyId: string, userId: string, role: string, id: string) {
  await getInboundOrder(companyId, userId, role, id);

  return prisma.$transaction(async (tx) => {
    const locked = await lockInboundMessageRow(tx, companyId, id);
    if (locked.status === 'ACCEPTED') throw ApiError.badRequest('Already accepted');
    if (locked.status === 'REJECTED') {
      return loadInboundWithSalesOrderTx(tx, companyId, id);
    }

    const updated = await tx.inboundOrderMessage.updateMany({
      where: {
        id: locked.id,
        companyId,
        status: { notIn: INBOUND_TERMINAL_STATUSES },
      },
      data: { status: 'REJECTED' },
    });
    if (updated.count !== 1) {
      const current = await tx.inboundOrderMessage.findFirst({ where: { id: locked.id, companyId } });
      if (current?.status === 'ACCEPTED') throw ApiError.badRequest('Already accepted');
      if (current?.status === 'REJECTED') {
        return loadInboundWithSalesOrderTx(tx, companyId, id);
      }
      throw ApiError.conflict('Customer PO status changed while rejecting. Refresh and retry.');
    }

    if (locked.salesOrderId) {
      await tx.salesOrder.updateMany({
        where: { id: locked.salesOrderId, companyId, status: 'DRAFT' },
        data: { status: 'CANCELLED' },
      });
    }
    return loadInboundWithSalesOrderTx(tx, companyId, id);
  });
}

/** Remove customer PO inbox row and cancel linked draft SO. Not allowed after inbox accept. */
export async function deleteInboundOrder(companyId: string, userId: string, role: string, id: string) {
  const msg = await getInboundOrder(companyId, userId, role, id);
  if (msg.status === 'ACCEPTED') {
    throw ApiError.badRequest('This customer PO was already confirmed — it cannot be deleted');
  }
  await cancelDraftSalesOrderLinkedToInbound(companyId, msg.salesOrderId);
  await prisma.inboundOrderMessage.delete({ where: { id: msg.id } });
  return { id: msg.id, salesOrderId: msg.salesOrderId };
}

/* ── Email inbox settings (CompanyIntegration EMAIL_INBOX) ─────────── */

export async function getEmailInboxSettings(companyId: string, userId: string, role: string) {
  await resolveProject(companyId, userId, role);
  if (role !== 'OWNER' && role !== 'INVENTORY_MANAGER') {
    throw ApiError.forbidden('Not allowed');
  }
  const row = await prisma.companyIntegration.findUnique({
    where: { companyId_provider: { companyId, provider: 'EMAIL_INBOX' } },
  });
  const s = (row?.settings ?? {}) as Record<string, unknown>;
  const password = typeof s.password === 'string' ? s.password : '';
  const isOwner = role === 'OWNER';
  return {
    configured: Boolean(row),
    host: (s.host as string) || '',
    port: Number(s.port) || 993,
    secure: s.secure !== false,
    user: (s.user as string) || '',
    password: isOwner && password ? `••••${password.slice(-4)}` : '',
    folder: (s.folder as string) || 'INBOX',
    enabled: s.enabled !== false,
    lastUid: typeof s.lastUid === 'number' ? s.lastUid : null,
    lastSyncAt: typeof s.lastSyncAt === 'string' ? s.lastSyncAt : null,
    lastError: typeof s.lastError === 'string' ? s.lastError : null,
  };
}

export async function saveEmailInboxSettings(
  companyId: string,
  userId: string,
  role: string,
  input: EmailInboxSettingsInput,
) {
  await resolveProject(companyId, userId, role);
  if (role !== 'OWNER') throw ApiError.forbidden('Only the owner can manage the order inbox');

  const existing = await prisma.companyIntegration.findUnique({
    where: { companyId_provider: { companyId, provider: 'EMAIL_INBOX' } },
  });
  const prev = (existing?.settings ?? {}) as Record<string, unknown>;
  let password = input.password ?? '';
  if (!password || isMaskedSecret(password)) {
    password = typeof prev.password === 'string' ? prev.password : '';
  }
  if (!password) throw ApiError.badRequest('IMAP password is required');

  const settings = {
    host: input.host.trim(),
    port: input.port,
    secure: input.secure,
    user: input.user.trim(),
    password,
    folder: input.folder.trim() || 'INBOX',
    enabled: input.enabled,
    lastUid: prev.lastUid ?? 0,
    lastSyncAt: prev.lastSyncAt ?? null,
    lastError: null,
  };

  const settingsJson = settings as Prisma.InputJsonValue;
  await prisma.companyIntegration.upsert({
    where: { companyId_provider: { companyId, provider: 'EMAIL_INBOX' } },
    create: {
      id: randomUUID(),
      companyId,
      provider: 'EMAIL_INBOX',
      settings: settingsJson,
      configuredBy: userId,
    },
    update: { settings: settingsJson, configuredBy: userId },
  });

  const wasDisabled = prev.enabled === false;
  const enabling = input.enabled !== false;
  if (enabling && (wasDisabled || input.ingestFromNow)) {
    const { markEmailInboxCaughtUp } = await import('./email-inbox.worker');
    try {
      await markEmailInboxCaughtUp(companyId);
    } catch (err) {
      throw ApiError.badRequest(`Could not start from new mail only: ${String(err)}`);
    }
  }

  return getEmailInboxSettings(companyId, userId, role);
}

export async function disableEmailInbox(companyId: string, userId: string, role: string) {
  await resolveProject(companyId, userId, role);
  if (role !== 'OWNER') throw ApiError.forbidden('Only the owner can manage the order inbox');
  const row = await prisma.companyIntegration.findUnique({
    where: { companyId_provider: { companyId, provider: 'EMAIL_INBOX' } },
  });
  if (!row) return getEmailInboxSettings(companyId, userId, role);
  const prev = (row.settings ?? {}) as Record<string, unknown>;
  await prisma.companyIntegration.update({
    where: { id: row.id },
    data: {
      settings: { ...prev, enabled: false, lastError: null } as Prisma.InputJsonValue,
    },
  });
  return getEmailInboxSettings(companyId, userId, role);
}

export async function skipEmailInboxHistory(companyId: string, userId: string, role: string) {
  await resolveProject(companyId, userId, role);
  if (role !== 'OWNER') throw ApiError.forbidden('Only the owner can manage the order inbox');
  const row = await prisma.companyIntegration.findUnique({
    where: { companyId_provider: { companyId, provider: 'EMAIL_INBOX' } },
  });
  if (!row) throw ApiError.badRequest('Save IMAP settings first');
  const { markEmailInboxCaughtUp } = await import('./email-inbox.worker');
  try {
    const lastUid = await markEmailInboxCaughtUp(companyId);
    return {
      ok: true as const,
      lastUid,
      message: `Only new mail will be ingested (skipped everything up to UID ${lastUid}).`,
    };
  } catch (err) {
    throw ApiError.badRequest(`Could not skip existing mail: ${String(err)}`);
  }
}

export async function testEmailInboxConnection(companyId: string, userId: string, role: string) {
  const settings = await getEmailInboxSettings(companyId, userId, role);
  if (!settings.configured) throw ApiError.badRequest('Save IMAP settings first');
  const { fetchEmailInboxConfig } = await import('./email-inbox.worker');
  const cfg = await fetchEmailInboxConfig(companyId);
  if (!cfg) throw ApiError.badRequest('IMAP settings incomplete');
  const { ImapFlow } = await import('imapflow');
  const client = new ImapFlow({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    auth: { user: cfg.user, pass: cfg.password },
    logger: false,
  });
  try {
    await client.connect();
    const lock = await client.getMailboxLock(cfg.folder);
    lock.release();
    await client.logout();
    return { ok: true, message: `Connected to ${cfg.host}/${cfg.folder}` };
  } catch (err) {
    throw ApiError.badRequest(`IMAP connection failed: ${String(err)}`);
  }
}

/* ── WhatsApp bridge status helpers (session owned by worker) ──────── */

export async function getWhatsAppBridgeStatus(companyId: string, userId: string, role: string) {
  await resolveProject(companyId, userId, role);
  if (role !== 'OWNER' && role !== 'INVENTORY_MANAGER') {
    throw ApiError.forbidden('Not allowed');
  }
  const row = await prisma.companyIntegration.findUnique({
    where: { companyId_provider: { companyId, provider: 'WHATSAPP_BRIDGE' } },
  });
  const s = (row?.settings ?? {}) as Record<string, unknown>;
  let status = (s.status as string) || 'DISCONNECTED';
  const sessionActive = status !== 'DISCONNECTED' && status !== 'ERROR' && s.enabled !== false;
  const authState = s.authState;
  const hasAuth =
    authState &&
    typeof authState === 'object' &&
    Object.keys(authState as object).length > 0;
  const { normalizeWhatsAppBridgeStatus } = await import('./whatsapp-bridge-state');
  status = normalizeWhatsAppBridgeStatus({ status, hasAuth: Boolean(hasAuth) });
  const worker = await import('./whatsapp-bridge.worker');
  // Re-open only when the socket is actually missing/stale — never compete with an in-flight 515 reconnect.
  if (sessionActive && status !== 'QR') {
    void worker.nudgeWhatsAppBridgeIfStale(companyId).catch(() => undefined);
  }
  // Pairing truth is the live socket; DB can lag RECONNECTING during 515 or brief 440 handoffs.
  if (sessionActive && worker.whatsAppBridgeSocketOpen(companyId)) {
    status = 'CONNECTED';
  }
  const storedQr = (s.qr as string) || null;
  const qr =
    status === 'CONNECTED' || status === 'RECONNECTING' || status === 'DISCONNECTED' || !sessionActive
      ? null
      : storedQr;
  return {
    configured: Boolean(row),
    enabled: sessionActive,
    status,
    phone: (s.phone as string) || null,
    lastSyncAt: (s.lastSyncAt as string) || null,
    lastError: (s.lastError as string) || null,
    connectingSince: (s.connectingSince as string) || null,
    qr,
    disclaimer: ''
  };
}

export async function requestWhatsAppQr(companyId: string, userId: string, role: string) {
  await resolveProject(companyId, userId, role);
  if (role !== 'OWNER') throw ApiError.forbidden('Only the owner can link WhatsApp');

  const existing = await prisma.companyIntegration.findUnique({
    where: { companyId_provider: { companyId, provider: 'WHATSAPP_BRIDGE' } },
  });
  const prev = ((existing?.settings ?? {}) as Record<string, unknown>) || {};

  // Already linked and live — do not tear down / re-show QR.
  if (prev.status === 'CONNECTED') {
    const { ensureWhatsAppBridgeForCompany } = await import('./whatsapp-bridge.worker');
    await ensureWhatsAppBridgeForCompany(companyId);
    return getWhatsAppBridgeStatus(companyId, userId, role);
  }

  await prisma.companyIntegration.upsert({
    where: { companyId_provider: { companyId, provider: 'WHATSAPP_BRIDGE' } },
    create: {
      id: randomUUID(),
      companyId,
      provider: 'WHATSAPP_BRIDGE',
      settings: { status: 'CONNECTING', enabled: true, authState: null, qr: null, lastError: null },
      configuredBy: userId,
    },
    update: {
      settings: {
        ...prev,
        status: 'CONNECTING',
        enabled: true,
        qr: null,
        lastError: null,
      },
      configuredBy: userId,
    },
  });
  const {
    ensureWhatsAppBridgeForCompany,
    clearWhatsAppReconnectTimerExport,
  } = await import('./whatsapp-bridge.worker');
  clearWhatsAppReconnectTimerExport(companyId);
  // Force recreate so a stuck RECONNECTING socket cannot block a new QR / restart.
  await ensureWhatsAppBridgeForCompany(companyId, { force: true });
  return getWhatsAppBridgeStatus(companyId, userId, role);
}

export async function disconnectWhatsAppBridge(companyId: string, userId: string, role: string) {
  await resolveProject(companyId, userId, role);
  if (role !== 'OWNER') throw ApiError.forbidden('Only the owner can disconnect WhatsApp');
  const disconnected = {
    status: 'DISCONNECTED' as const,
    enabled: false,
    authState: null,
    qr: null,
    phone: null,
    reconnectAttempts: 0,
    lastError: null,
  };
  await prisma.companyIntegration.upsert({
    where: { companyId_provider: { companyId, provider: 'WHATSAPP_BRIDGE' } },
    create: {
      id: randomUUID(),
      companyId,
      provider: 'WHATSAPP_BRIDGE',
      settings: disconnected,
      configuredBy: userId,
    },
    update: {
      settings: disconnected,
      configuredBy: userId,
    },
  });
  const { disconnectWhatsAppBridgeForCompany } = await import('./whatsapp-bridge.worker');
  await disconnectWhatsAppBridgeForCompany(companyId);
  return getWhatsAppBridgeStatus(companyId, userId, role);
}
