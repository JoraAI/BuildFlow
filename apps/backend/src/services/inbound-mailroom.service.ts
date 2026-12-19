/**
 * Enterprise IM — PO mailroom board (queue vs dispatch staging).
 */
import { randomUUID } from 'crypto';
import type { Prisma } from '@prisma/client';
import {
  addCalendarDays,
  dateOnlyFromDate,
  parseDateOnlyToDate,
  shipBySla,
  worstSla,
  todayDateOnly,
  DEFAULT_PO_SHIP_BY_DAYS,
  type ShipBySla,
  type ApplyExternalInvoiceInput,
  type ExternalInvoiceUploadInput,
  type PatchMailroomShipByInput,
} from '@buildflow/shared';
import { prisma } from '../lib/prisma';
import { ApiError } from '../utils/errors';
import { assertProjectAccess } from '../middleware/project-access.middleware';
import { getDefaultProjectId } from './module-gate.service';
import {
  createDeliveryRun,
  getDeliveryRun,
  listOpenShipments,
  updateDeliveryRun,
} from './delivery-run.service';
import {
  collectVisionImages,
  isImageAttachment,
  isPdfAttachment,
} from './inbound-po-routing';
import {
  callLlmForExtraction as textLlm,
  callLlmForVisionExtraction,
} from './tender-extract.service';

const RIDE_VEHICLE_CODE = 'RIDE';

async function resolveProject(companyId: string, userId: string, role: string) {
  const projectId = await getDefaultProjectId(companyId);
  if (!projectId) throw ApiError.forbidden('This feature is not available on your plan.');
  await assertProjectAccess(companyId, userId, role as never, projectId);
  return projectId;
}

async function defaultShipByDays(companyId: string): Promise<number> {
  const row = await prisma.company.findUnique({ where: { id: companyId }, select: { reportSettings: true } });
  const settings = (row?.reportSettings ?? {}) as Record<string, unknown>;
  const mailroom = settings.poMailroom as { defaultShipByDays?: number } | undefined;
  const n = mailroom?.defaultShipByDays;
  if (typeof n === 'number' && n >= 1 && n <= 30) return Math.floor(n);
  return DEFAULT_PO_SHIP_BY_DAYS;
}

function lineShipByDate(
  linePromised: Date | null | undefined,
  soExpected: Date | null | undefined,
  inboundReceived: Date,
  defaultDays: number,
): string {
  if (linePromised) return dateOnlyFromDate(linePromised);
  if (soExpected) return dateOnlyFromDate(soExpected);
  return addCalendarDays(dateOnlyFromDate(inboundReceived), defaultDays);
}

export async function ensureSalesOrderDefaultShipBy(
  companyId: string,
  salesOrderId: string,
  inboundReceivedAt: Date,
): Promise<void> {
  const so = await prisma.salesOrder.findFirst({
    where: { id: salesOrderId, companyId },
    select: { expectedDelivery: true },
  });
  if (!so || so.expectedDelivery) return;
  const days = await defaultShipByDays(companyId);
  const shipBy = addCalendarDays(dateOnlyFromDate(inboundReceivedAt), days);
  await prisma.salesOrder.update({
    where: { id: salesOrderId },
    data: { expectedDelivery: parseDateOnlyToDate(shipBy) },
  });
}

export async function getMailroomBoard(companyId: string, userId: string, role: string) {
  await resolveProject(companyId, userId, role);
  const today = todayDateOnly();
  const defaultDays = await defaultShipByDays(companyId);

  const [inboundAccepted, openLines, draftRuns] = await Promise.all([
    prisma.inboundOrderMessage.findMany({
      where: { companyId, status: 'ACCEPTED', salesOrderId: { not: null } },
      include: {
        salesOrder: { include: { lines: true } },
      },
      orderBy: { receivedAt: 'asc' },
      take: 200,
    }),
    listOpenShipments(companyId, userId, role),
    prisma.deliveryRun.findMany({
      where: { companyId, status: 'DRAFT' },
      include: { lines: true, vehicles: true },
      orderBy: { updatedAt: 'desc' },
      take: 50,
    }),
  ]);

  const openByLineId = new Map(openLines.map((l) => [l.salesOrderLineId, l]));
  const openByOrder = new Map<string, typeof openLines>();
  for (const l of openLines) {
    const arr = openByOrder.get(l.salesOrderId) ?? [];
    arr.push(l);
    openByOrder.set(l.salesOrderId, arr);
  }

  const needsReview = await prisma.inboundOrderMessage.findMany({
    where: { companyId, status: { in: ['NEEDS_REVIEW', 'FAILED', 'EXTRACTING', 'RECEIVED'] } },
    orderBy: { receivedAt: 'desc' },
    take: 50,
    select: {
      id: true,
      channel: true,
      subject: true,
      status: true,
      receivedAt: true,
      fromPhone: true,
      fromAddress: true,
    },
  });

  const poQueue: Array<{
    inboundId: string;
    salesOrderId: string;
    soNumber: string;
    customerName: string;
    channel: string;
    externalPoNumber: string | null;
    receivedAt: string;
    shipBy: string;
    sla: ShipBySla;
    lines: Array<{
      salesOrderLineId: string;
      itemName: string;
      remainingQty: number;
      unit: string;
      reservedQty: number;
      shipBy: string;
      sla: ShipBySla;
    }>;
  }> = [];

  let openLineCount = 0;
  let overdueLineCount = 0;
  let dueSoonCount = 0;

  for (const row of inboundAccepted) {
    const so = row.salesOrder;
    if (!so || so.status !== 'CONFIRMED') continue;
    const orderLines = openByOrder.get(so.id) ?? [];
    if (orderLines.length === 0) continue;

    const extract = row.extractJson as { externalPoNumber?: string | null } | null;
    const lines = orderLines.map((l) => {
      const sol = so.lines.find((x) => x.id === l.salesOrderLineId);
      const shipBy = lineShipByDate(
        sol?.promisedShipBy,
        so.expectedDelivery,
        row.receivedAt,
        defaultDays,
      );
      const sla = shipBySla(shipBy, today);
      if (sla === 'overdue') overdueLineCount += 1;
      if (sla === 'due_soon') dueSoonCount += 1;
      openLineCount += 1;
      return {
        salesOrderLineId: l.salesOrderLineId,
        itemName: l.itemName,
        remainingQty: l.remainingQty,
        unit: l.unit,
        reservedQty: l.reservedQty,
        shipBy,
        sla,
      };
    });

    const cardShipBy = lines.reduce(
      (min, ln) => (ln.shipBy < min ? ln.shipBy : min),
      lines[0]!.shipBy,
    );
    const cardSla = worstSla(lines.map((l) => l.sla));

    poQueue.push({
      inboundId: row.id,
      salesOrderId: so.id,
      soNumber: so.soNumber,
      customerName: so.customerName,
      channel: row.channel,
      externalPoNumber: extract?.externalPoNumber ?? null,
      receivedAt: row.receivedAt.toISOString(),
      shipBy: cardShipBy,
      sla: cardSla,
      lines,
    });
  }

  const stagingSoIds = [...new Set(draftRuns.flatMap((r) => r.lines.map((l) => l.salesOrderId)))];
  const stagingSos =
    stagingSoIds.length > 0
      ? await prisma.salesOrder.findMany({
          where: { id: { in: stagingSoIds } },
          select: { id: true, soNumber: true },
        })
      : [];
  const soNumbers = new Map(stagingSos.map((s) => [s.id, s.soNumber]));

  const dispatchStaging = draftRuns
    .filter((r) => r.lines.length > 0)
    .map((run) => ({
      draftRunId: run.id,
      rideName: run.rideName,
      runNumber: run.runNumber,
      runDate: run.runDate.toISOString().slice(0, 10),
      lines: run.lines.map((l) => {
        const open = openByLineId.get(l.salesOrderLineId);
        return {
          salesOrderId: l.salesOrderId,
          soNumber: soNumbers.get(l.salesOrderId) ?? '—',
          salesOrderLineId: l.salesOrderLineId,
          customerName: l.customerName,
          itemName: l.itemName,
          unit: l.unit,
          reservedQty: Number(l.quantity),
          orderedQty: open?.orderedQty ?? Number(l.quantity),
          remainingQty: open?.remainingQty ?? 0,
          rate: Number(l.rate),
        };
      }),
    }));

  return {
    summary: {
      poCount: poQueue.length,
      openLineCount,
      overdueLineCount,
      dueSoonCount,
      stagingRideCount: dispatchStaging.length,
    },
    needsReview,
    poQueue,
    dispatchStaging,
  };
}

export async function patchMailroomShipBy(
  companyId: string,
  userId: string,
  role: string,
  input: PatchMailroomShipByInput,
) {
  await resolveProject(companyId, userId, role);
  const shipDate = parseDateOnlyToDate(input.shipBy);

  if (input.salesOrderLineId) {
    const line = await prisma.salesOrderLine.findFirst({
      where: { id: input.salesOrderLineId, salesOrder: { companyId } },
    });
    if (!line) throw ApiError.notFound('Sales order line not found');
    await prisma.salesOrderLine.update({
      where: { id: line.id },
      data: { promisedShipBy: shipDate },
    });
    return { salesOrderLineId: line.id, shipBy: input.shipBy };
  }

  const so = await prisma.salesOrder.findFirst({
    where: { id: input.salesOrderId!, companyId },
  });
  if (!so) throw ApiError.notFound('Sales order not found');
  await prisma.salesOrder.update({
    where: { id: so.id },
    data: { expectedDelivery: shipDate },
  });
  return { salesOrderId: so.id, shipBy: input.shipBy };
}

function defaultVehiclePayload(plannedDepartAt = new Date()) {
  return {
    code: RIDE_VEHICLE_CODE,
    label: 'Assign on ride board',
    driverName: null as string | null,
    transportMode: 'OWN' as const,
    transporterName: null as string | null,
    plannedDepartAt,
  };
}

function mergeRunLineInputs(
  existing: Array<{ salesOrderLineId: string; quantity: unknown; tentativeDeliveryAt?: Date | null }>,
  additions: Array<{ salesOrderLineId: string; quantity: number }>,
) {
  const map = new Map<string, { salesOrderLineId: string; quantity: number; vehicleCode: string }>();
  for (const l of existing) {
    map.set(l.salesOrderLineId, {
      salesOrderLineId: l.salesOrderLineId,
      quantity: Number(l.quantity),
      vehicleCode: RIDE_VEHICLE_CODE,
    });
  }
  for (const a of additions) {
    map.set(a.salesOrderLineId, {
      salesOrderLineId: a.salesOrderLineId,
      quantity: a.quantity,
      vehicleCode: RIDE_VEHICLE_CODE,
    });
  }
  return [...map.values()];
}

export async function stageLinesOnDraftRide(
  companyId: string,
  userId: string,
  role: string,
  opts: {
    draftRunId?: string;
    rideName?: string;
    lines: Array<{ salesOrderLineId: string; quantity: number }>;
  },
) {
  if (opts.lines.length === 0) throw ApiError.badRequest('Select at least one line');

  const runDate = new Date();
  const vehicle = defaultVehiclePayload(runDate);

  if (opts.draftRunId) {
    const existing = await getDeliveryRun(companyId, userId, role, opts.draftRunId);
    const merged = mergeRunLineInputs(existing.lines, opts.lines);
    return updateDeliveryRun(companyId, userId, role, opts.draftRunId, {
      runDate: existing.runDate ?? runDate,
      vehicles: [
        {
          ...vehicle,
          fleetVehicleId: existing.vehicles[0]?.fleetVehicleId ?? undefined,
          label: existing.vehicles[0]?.label ?? vehicle.label,
          driverName: existing.vehicles[0]?.driverName ?? null,
          plannedDepartAt: existing.vehicles[0]?.plannedDepartAt ?? runDate,
        },
      ],
      lines: merged,
    });
  }

  return createDeliveryRun(companyId, userId, role, {
    rideName: (opts.rideName ?? `PO mailroom ${dateOnlyFromDate(runDate)}`).trim(),
    runDate,
    vehicles: [vehicle],
    lines: opts.lines.map((l) => ({
      salesOrderLineId: l.salesOrderLineId,
      quantity: l.quantity,
      vehicleCode: RIDE_VEHICLE_CODE,
    })),
  });
}

type InvoiceExtractLine = { description: string; quantity: number; unit?: string | null };

async function extractExternalInvoiceLines(
  companyId: string,
  fileContent: string,
  filename: string,
  contentType: string,
): Promise<InvoiceExtractLine[]> {
  const buf = Buffer.from(fileContent, 'base64');
  const prompt =
    'Extract line items from this sales invoice (not a purchase order). Return STRICT JSON: ' +
    '{"lines":[{"description":string,"quantity":number,"unit":string|null}]}. Quantities must be > 0.';

  let raw: string | null = null;
  if (isImageAttachment({ filename, contentType })) {
    raw = await callLlmForVisionExtraction(companyId, {
      prompt,
      images: [{ mime: contentType.startsWith('image/') ? contentType : 'image/jpeg', base64: fileContent }],
    });
  } else if (isPdfAttachment({ filename, contentType })) {
    const visionImages = collectVisionImages([{ filename, contentType, base64: fileContent }]);
    if (visionImages.length > 0) {
      raw = await callLlmForVisionExtraction(companyId, { prompt, images: visionImages });
    }
  }
  if (!raw) {
    const text = buf.length < 500_000 ? buf.toString('utf8').slice(0, 20_000) : '';
    raw = await textLlm(companyId, `${prompt}\n\n--- INVOICE TEXT ---\n${text}`);
  }
  if (!raw) throw ApiError.badRequest('AI extraction is not configured for invoices');

  let parsed: { lines?: InvoiceExtractLine[] };
  try {
    parsed = JSON.parse(raw) as { lines?: InvoiceExtractLine[] };
  } catch {
    throw ApiError.badRequest('Could not parse invoice extract — try a clearer PDF or image');
  }
  const lines = (parsed.lines ?? []).filter((l) => l.description?.trim() && l.quantity > 0);
  if (lines.length === 0) throw ApiError.badRequest('No invoice lines found in this document');
  return lines;
}

function normalizeDesc(s: string): string {
  return s.toLowerCase().replace(/\s+/g, ' ').trim();
}

export async function uploadExternalInvoice(
  companyId: string,
  userId: string,
  role: string,
  input: ExternalInvoiceUploadInput,
) {
  await resolveProject(companyId, userId, role);
  const so = await prisma.salesOrder.findFirst({
    where: { id: input.salesOrderId, companyId },
    include: { lines: true },
  });
  if (!so) throw ApiError.notFound('Sales order not found');

  const openLines = await listOpenShipments(companyId, userId, role);
  const openForOrder = openLines.filter((l) => l.salesOrderId === so.id);
  if (openForOrder.length === 0) {
    throw ApiError.badRequest('No remaining lines on this order to match');
  }

  const extracted = await extractExternalInvoiceLines(
    companyId,
    input.fileContent,
    input.filename,
    input.contentType,
  );

  const matches: Array<{
    salesOrderLineId: string;
    itemName: string;
    suggestedQty: number;
    maxQty: number;
    confidence: number;
    invoiceDescription: string;
  }> = [];

  for (const inv of extracted) {
    const invNorm = normalizeDesc(inv.description);
    let best: (typeof openForOrder)[0] | null = null;
    let bestScore = 0;
    for (const line of openForOrder) {
      const nameNorm = normalizeDesc(line.itemName);
      let score = 0;
      if (nameNorm === invNorm) score = 1;
      else if (nameNorm.includes(invNorm) || invNorm.includes(nameNorm)) score = 0.75;
      else if (invNorm.split(' ').some((w) => w.length > 3 && nameNorm.includes(w))) score = 0.45;
      if (score > bestScore) {
        bestScore = score;
        best = line;
      }
    }
    if (!best || bestScore < 0.4) continue;
    const qty = Math.min(Number(inv.quantity), best.remainingQty);
    if (qty <= 0) continue;
    matches.push({
      salesOrderLineId: best.salesOrderLineId,
      itemName: best.itemName,
      suggestedQty: qty,
      maxQty: best.remainingQty,
      confidence: bestScore,
      invoiceDescription: inv.description,
    });
  }

  if (matches.length === 0) {
    throw ApiError.badRequest('Could not match invoice lines to open PO lines — map manually in Add to ride');
  }

  const doc = await prisma.externalDispatchDocument.create({
    data: {
      id: randomUUID(),
      companyId,
      inboundOrderMessageId: input.inboundOrderMessageId ?? null,
      salesOrderId: so.id,
      filename: input.filename,
      contentType: input.contentType,
      status: 'REVIEW',
      extractJson: { lines: extracted } as Prisma.InputJsonValue,
      matchJson: { matches } as Prisma.InputJsonValue,
      createdBy: userId,
    },
  });

  return { documentId: doc.id, matches, extractedLines: extracted };
}

export async function applyExternalInvoice(
  companyId: string,
  userId: string,
  role: string,
  documentId: string,
  input: ApplyExternalInvoiceInput,
) {
  const doc = await prisma.externalDispatchDocument.findFirst({
    where: { id: documentId, companyId },
  });
  if (!doc) throw ApiError.notFound('Invoice document not found');
  if (doc.status === 'APPLIED') throw ApiError.badRequest('Invoice already applied');

  const selected = input.matches.filter((m) => m.selected !== false);
  if (selected.length === 0) throw ApiError.badRequest('Select at least one line');

  const rideName =
    input.rideName?.trim() ||
    `Invoice ${doc.filename.replace(/\.[^.]+$/, '').slice(0, 40)}`;

  const run = await stageLinesOnDraftRide(companyId, userId, role, {
    draftRunId: input.draftRunId,
    rideName,
    lines: selected.map((m) => ({
      salesOrderLineId: m.salesOrderLineId,
      quantity: m.quantity,
    })),
  });

  await prisma.externalDispatchDocument.update({
    where: { id: doc.id },
    data: {
      status: 'APPLIED',
      matchJson: {
        ...(doc.matchJson as object),
        applied: input.matches,
        draftRunId: run.id,
      } as Prisma.InputJsonValue,
    },
  });

  return run;
}