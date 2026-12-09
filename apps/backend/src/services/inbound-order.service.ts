/**
 * Inbound customer POs → LLM extract → catalog match → Sales Order DRAFT → human confirm.
 */
import { createHash, randomUUID } from 'crypto';
import type { InboundOrderChannel, InboundOrderStatus, Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { logger } from '../config/logger';
import { ApiError } from '../utils/errors';
import { assertProjectAccess } from '../middleware/project-access.middleware';
import { getDefaultProjectId } from './module-gate.service';
import { extractText, callLlmForExtraction } from './tender-extract.service';
import { ocrImageToText } from './ocr.service';
import { createSalesOrder, updateSalesOrderStatus } from './sales-order.service';
import { isMaskedSecret } from './integration.service';
import type {
  InboundOrderExtract,
  InboundOrderLine,
  InboundOrderUploadInput,
  PatchInboundOrderInput,
  EmailInboxSettingsInput,
} from '@buildflow/shared';

const MAX_TEXT_CHARS = 24_000;

type AttachmentMeta = {
  filename: string;
  contentType: string;
  /** Present for upload path / in-memory worker payloads. */
  base64?: string;
};

type CatalogRow = {
  id: string;
  name: string;
  sku: string | null;
  itemCode: string | null;
  barcode: string | null;
  unit: string;
  rate: Prisma.Decimal;
  gstRate: Prisma.Decimal;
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

function normalizeKey(v: string): string {
  return v.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

async function resolveProject(companyId: string, userId: string, role: string) {
  const projectId = await getDefaultProjectId(companyId);
  if (!projectId) throw ApiError.forbidden('This feature is not available on your plan.');
  await assertProjectAccess(companyId, userId, role as never, projectId);
  return projectId;
}

function buildPoExtractPrompt(text: string): string {
  const truncated = text.length > MAX_TEXT_CHARS ? `${text.slice(0, MAX_TEXT_CHARS)}\n…[truncated]` : text;
  return (
    'Extract a customer purchase order (buyer ordering from a distributor) from the text below. ' +
    'Return STRICT JSON with this shape (null when absent):\n' +
    '{\n' +
    '  "customerName": string|null, "customerPhone": string|null, "customerEmail": string|null,\n' +
    '  "customerGstin": string|null, "externalPoNumber": string|null,\n' +
    '  "orderDate": "YYYY-MM-DD"|null, "expectedDelivery": "YYYY-MM-DD"|null,\n' +
    '  "notes": string|null, "confidence": number(0-1),\n' +
    '  "lines": [{"description": string, "sku": string|null, "quantity": number, ' +
    '"unit": string|null, "rate": number|null}]\n' +
    '}\n' +
    'List every ordered item line; do not invent SKUs. Quantities must be > 0.\n\n' +
    `--- PURCHASE ORDER TEXT ---\n${truncated}`
  );
}

function scoreMatch(line: { description: string; sku?: string | null }, r: CatalogRow): number {
  const desc = normalizeKey(line.description);
  const sku = normalizeKey(line.sku ?? '');
  const name = normalizeKey(r.name);
  const codes = [r.sku, r.itemCode, r.barcode].filter(Boolean).map((c) => normalizeKey(String(c)));

  if (sku && codes.includes(sku)) return 1;
  if (sku && name === sku) return 0.95;
  if (desc && name === desc) return 0.95;
  if (desc && (desc.includes(name) || name.includes(desc)) && name.length >= 3) {
    const overlap = Math.min(desc.length, name.length) / Math.max(desc.length, name.length);
    return 0.55 + 0.35 * overlap;
  }
  for (const c of codes) {
    if (c && desc.includes(c)) return 0.7;
  }
  return 0;
}

function matchLineToCatalog(
  line: { description: string; sku?: string | null },
  resources: CatalogRow[],
): { resourceId: string | null; resourceName: string | null; confidence: number; unmatchedReason: string | null } {
  let best: { row: CatalogRow; score: number } | null = null;
  for (const r of resources) {
    const score = scoreMatch(line, r);
    if (!best || score > best.score) best = { row: r, score };
  }
  if (!best || best.score < 0.55) {
    return {
      resourceId: null,
      resourceName: null,
      confidence: best?.score ?? 0,
      unmatchedReason: 'No confident catalog match',
    };
  }
  const close = resources.filter((r) => scoreMatch(line, r) >= best!.score - 0.05 && scoreMatch(line, r) >= 0.55);
  if (close.length > 1 && best.score < 0.9) {
    return {
      resourceId: null,
      resourceName: null,
      confidence: best.score,
      unmatchedReason: `Ambiguous: ${close
        .slice(0, 3)
        .map((c) => c.name)
        .join(', ')}`,
    };
  }
  return {
    resourceId: best.row.id,
    resourceName: best.row.name,
    confidence: best.score,
    unmatchedReason: null,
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
    const isImage =
      /^image\//.test(att.contentType) || /\.(jpe?g|png|webp|gif|bmp)$/i.test(att.filename);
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
    lines.push({
      description,
      sku: str(row.sku),
      quantity,
      unit: str(row.unit),
      rate: row.rate == null || row.rate === '' ? null : num(row.rate),
      gstRate: row.gstRate == null || row.gstRate === '' ? null : num(row.gstRate),
      resourceId: str(row.resourceId),
      resourceName: str(row.resourceName),
      confidence: row.confidence == null ? null : num(row.confidence),
      unmatchedReason: str(row.unmatchedReason),
      keep: row.keep === false ? false : true,
    });
  }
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
    confidence: num(parsed.confidence),
    lines,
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
      await updateSalesOrderStatus(companyId, userId, role, existingSalesOrderId, 'cancel').catch(() => undefined);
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

  if (existingSalesOrderId) {
    await updateSalesOrderStatus(companyId, userId, role, existingSalesOrderId, 'cancel').catch(() => undefined);
  }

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

export async function ingestInboundMessage(input: IngestInboundInput) {
  const existing = await prisma.inboundOrderMessage.findUnique({
    where: {
      companyId_channel_externalId: {
        companyId: input.companyId,
        channel: input.channel,
        externalId: input.externalId,
      },
    },
  });
  if (existing) return existing;

  const attachments = input.attachments ?? [];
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
    const text = await textFromAttachments(opts?.attachmentsWithContent ?? [], msg.rawText);
    if (!text.trim()) {
      return prisma.inboundOrderMessage.update({
        where: { id },
        data: {
          status: 'FAILED',
          errorNotes: 'No extractable text found in message or attachments.',
        },
      });
    }

    const llmRaw = await callLlmForExtraction(msg.companyId, buildPoExtractPrompt(text));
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

    const resources = await prisma.resource.findMany({
      where: { companyId: msg.companyId, isDeleted: false },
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
    });

    const extract = asExtract(parsed);
    extract.lines = extract.lines.map((line: InboundOrderLine) => {
      const match = matchLineToCatalog(line, resources);
      const catalog = match.resourceId ? resources.find((r) => r.id === match.resourceId) : null;
      return {
        ...line,
        resourceId: match.resourceId,
        resourceName: match.resourceName,
        confidence: match.confidence,
        unmatchedReason: match.unmatchedReason,
        unit: line.unit || catalog?.unit || line.unit,
        rate: line.rate && line.rate > 0 ? line.rate : catalog ? Number(catalog.rate) : line.rate,
        gstRate: line.gstRate ?? (catalog ? Number(catalog.gstRate) : null),
        keep: true,
      };
    });

    if (msg.fromPhone && !extract.customerPhone) extract.customerPhone = msg.fromPhone;
    if (msg.fromAddress && !extract.customerEmail) extract.customerEmail = msg.fromAddress;

    const customer = await resolveCustomer(msg.companyId, extract);
    if (customer) {
      extract.customerId = customer.id;
      extract.customerName = extract.customerName || customer.name;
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
      data: { status: 'FAILED', errorNotes: String(err) },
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
  return ingestInboundMessage({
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
    confidence: num((msg.extractJson as Record<string, unknown> | null)?.confidence),
    lines: input.lines,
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

export async function acceptInboundOrder(companyId: string, userId: string, role: string, id: string) {
  const msg = await getInboundOrder(companyId, userId, role, id);
  if (msg.status === 'ACCEPTED') return msg;
  if (msg.status === 'REJECTED') throw ApiError.badRequest('Inbound order was rejected');

  const extract = asExtract(msg.extractJson);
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

  let salesOrderId = msg.salesOrderId;
  if (!salesOrderId) {
    salesOrderId = await rebuildDraftSalesOrder(companyId, userId, role, msg.channel, extract, null);
  } else {
    // Ensure SO lines match latest extract before confirm.
    salesOrderId = await rebuildDraftSalesOrder(companyId, userId, role, msg.channel, extract, salesOrderId);
  }
  if (!salesOrderId) throw ApiError.badRequest('Could not build draft sales order');

  await updateSalesOrderStatus(companyId, userId, role, salesOrderId, 'confirm');

  return prisma.inboundOrderMessage.update({
    where: { id },
    data: { status: 'ACCEPTED', salesOrderId, extractJson: extract as unknown as Prisma.InputJsonValue },
    include: { salesOrder: { include: { lines: true } } },
  });
}

export async function rejectInboundOrder(companyId: string, userId: string, role: string, id: string) {
  const msg = await getInboundOrder(companyId, userId, role, id);
  if (msg.status === 'ACCEPTED') throw ApiError.badRequest('Already accepted');
  if (msg.salesOrderId) {
    const so = await prisma.salesOrder.findFirst({
      where: { id: msg.salesOrderId, companyId },
      select: { status: true },
    });
    if (so?.status === 'DRAFT') {
      await updateSalesOrderStatus(companyId, userId, role, msg.salesOrderId, 'cancel').catch(() => undefined);
    }
  }
  return prisma.inboundOrderMessage.update({
    where: { id },
    data: { status: 'REJECTED' },
    include: { salesOrder: { include: { lines: true } } },
  });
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

  return getEmailInboxSettings(companyId, userId, role);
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
  return {
    configured: Boolean(row),
    status: (s.status as string) || 'DISCONNECTED',
    phone: (s.phone as string) || null,
    lastSyncAt: (s.lastSyncAt as string) || null,
    lastError: (s.lastError as string) || null,
    qr: (s.qr as string) || null,
    disclaimer:
      'Uses an unofficial WhatsApp linked-device session (like WhatsApp Web). Against Meta ToS; sessions can expire; prefer Upload PO if the bridge disconnects.',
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
  const { ensureWhatsAppBridgeForCompany } = await import('./whatsapp-bridge.worker');
  // Force recreate so a stuck RECONNECTING socket cannot block a new QR / restart.
  await ensureWhatsAppBridgeForCompany(companyId, { force: true });
  return getWhatsAppBridgeStatus(companyId, userId, role);
}

export async function disconnectWhatsAppBridge(companyId: string, userId: string, role: string) {
  await resolveProject(companyId, userId, role);
  if (role !== 'OWNER') throw ApiError.forbidden('Only the owner can disconnect WhatsApp');
  const { disconnectWhatsAppBridgeForCompany } = await import('./whatsapp-bridge.worker');
  await disconnectWhatsAppBridgeForCompany(companyId);
  await prisma.companyIntegration.upsert({
    where: { companyId_provider: { companyId, provider: 'WHATSAPP_BRIDGE' } },
    create: {
      id: randomUUID(),
      companyId,
      provider: 'WHATSAPP_BRIDGE',
      settings: { status: 'DISCONNECTED', enabled: false, authState: null, qr: null },
      configuredBy: userId,
    },
    update: {
      settings: { status: 'DISCONNECTED', enabled: false, authState: null, qr: null, phone: null },
      configuredBy: userId,
    },
  });
  return getWhatsAppBridgeStatus(companyId, userId, role);
}
