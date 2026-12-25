/**
 * Enterprise mailroom — compare confirmed dispatch qty on PO runs vs stock OUT posted
 * (partial stock-out when warehouse balance is short is intentional).
 */
import { prisma } from '../lib/prisma';
import { parseDateOnlyToDate, todayDateOnly, addCalendarDays } from '@buildflow/shared';
import type { MailroomDispatchReconciliationQuery } from '@buildflow/shared';
import { assertProjectAccess } from '../middleware/project-access.middleware';
import { getDefaultProjectId } from './module-gate.service';
import { loadUnitFactors, unitFactorKey, toBaseQty } from './company-unit.service';
import { ApiError } from '../utils/errors';

const QTY_EPS = 0.0001;

async function resolveProject(companyId: string, userId: string, role: string) {
  const projectId = await getDefaultProjectId(companyId);
  if (!projectId) {
    throw ApiError.badRequest('Default inventory project is not configured for this company');
  }
  await assertProjectAccess(companyId, userId, role as never, projectId);
  return projectId;
}

export type ChallanResourceLineSplitInput = {
  lineKey: string;
  dispatchQty: number;
  unitFactor: number;
};

/** Split one challan's total stock OUT (base qty) across lines that share a resource — no double counting. */
export function splitStockOutBaseAcrossChallanResourceLines(
  lines: ChallanResourceLineSplitInput[],
  totalStockOutBase: number,
): Map<string, number> {
  const ordered = [...lines].sort((a, b) => a.lineKey.localeCompare(b.lineKey));
  let remaining = Math.max(0, totalStockOutBase);
  const out = new Map<string, number>();
  for (const line of ordered) {
    const factor = line.unitFactor > 0 ? line.unitFactor : 1;
    const needBase = toBaseQty(line.dispatchQty, factor);
    const alloc = Math.min(remaining, needBase);
    remaining -= alloc;
    out.set(line.lineKey, alloc);
  }
  return out;
}

export function mailroomStockShortfallLineUnits(
  dispatchQty: number,
  stockOutBaseQty: number,
  unitFactor: number,
): { stockOutQty: number; shortageQty: number } {
  const factor = unitFactor > 0 ? unitFactor : 1;
  const stockOutQty = stockOutBaseQty / factor;
  const rawShort = dispatchQty - stockOutQty;
  return {
    stockOutQty,
    shortageQty: rawShort > QTY_EPS ? rawShort : 0,
  };
}

export type MailroomDispatchReconciliationRow = {
  externalDocumentId: string | null;
  deliveryRunId: string;
  runNumber: string;
  dispatchedAt: string;
  dcId: string;
  dcNumber: string;
  salesOrderId: string | null;
  soNumber: string | null;
  customerName: string | null;
  salesOrderLineId: string;
  itemName: string;
  unit: string;
  resourceId: string;
  dispatchQty: number;
  stockOutQty: number;
  shortageQty: number;
};

export async function getMailroomDispatchStockReconciliation(
  companyId: string,
  userId: string,
  role: string,
  query?: MailroomDispatchReconciliationQuery,
) {
  const projectId = await resolveProject(companyId, userId, role);
  const limit = query?.limit ?? 80;
  const today = todayDateOnly();
  const defaultFrom = addCalendarDays(today, -30);
  const from = query?.from ? parseDateOnlyToDate(query.from) : parseDateOnlyToDate(defaultFrom);
  const to = query?.to ? parseDateOnlyToDate(query.to) : parseDateOnlyToDate(today);
  to.setHours(23, 59, 59, 999);

  const appliedDocs = await prisma.externalDispatchDocument.findMany({
    where: {
      companyId,
      status: 'APPLIED',
      deliveryRunId: { not: null },
      dispatchedAt: { gte: from, lte: to },
    },
    orderBy: { dispatchedAt: 'desc' },
    take: limit,
    select: {
      id: true,
      deliveryRunId: true,
      dispatchedAt: true,
      salesOrderId: true,
      salesOrder: { select: { soNumber: true, customerName: true } },
    },
  });

  const inboundSoIds = [
    ...new Set(
      (
        await prisma.inboundOrderMessage.findMany({
          where: { companyId, status: 'ACCEPTED', salesOrderId: { not: null } },
          select: { salesOrderId: true },
        })
      )
        .map((row) => row.salesOrderId)
        .filter((id): id is string => Boolean(id)),
    ),
  ];

  const docRunIds = appliedDocs.map((d) => d.deliveryRunId!).filter(Boolean);
  const directRuns =
    inboundSoIds.length > 0
      ? await prisma.deliveryRun.findMany({
          where: {
            companyId,
            projectId,
            status: 'DISPATCHED',
            dispatchedAt: { gte: from, lte: to },
            ...(docRunIds.length ? { id: { notIn: docRunIds } } : {}),
            lines: { some: { salesOrderId: { in: inboundSoIds } } },
          },
          orderBy: { dispatchedAt: 'desc' },
          take: Math.max(0, limit - appliedDocs.length),
          select: {
            id: true,
            runNumber: true,
            dispatchedAt: true,
            lines: {
              select: {
                salesOrderId: true,
                customerName: true,
              },
              take: 1,
            },
          },
        })
      : [];

  const runMeta = new Map<
    string,
    {
      externalDocumentId: string | null;
      dispatchedAt: Date;
      soNumber: string | null;
      customerName: string | null;
      salesOrderId: string | null;
    }
  >();

  for (const doc of appliedDocs) {
    if (!doc.deliveryRunId) continue;
    runMeta.set(doc.deliveryRunId, {
      externalDocumentId: doc.id,
      dispatchedAt: doc.dispatchedAt ?? new Date(),
      soNumber: doc.salesOrder?.soNumber ?? null,
      customerName: doc.salesOrder?.customerName ?? null,
      salesOrderId: doc.salesOrderId,
    });
  }
  const directSoIds = [
    ...new Set(
      directRuns
        .map((run) => run.lines[0]?.salesOrderId)
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  const directSoById = new Map(
    (
      directSoIds.length
        ? await prisma.salesOrder.findMany({
            where: { companyId, id: { in: directSoIds } },
            select: { id: true, soNumber: true, customerName: true },
          })
        : []
    ).map((so) => [so.id, so] as const),
  );
  for (const run of directRuns) {
    if (runMeta.has(run.id)) continue;
    const hint = run.lines[0];
    const so = hint?.salesOrderId ? directSoById.get(hint.salesOrderId) : undefined;
    runMeta.set(run.id, {
      externalDocumentId: null,
      dispatchedAt: run.dispatchedAt ?? new Date(),
      soNumber: so?.soNumber ?? null,
      customerName: so?.customerName ?? hint?.customerName ?? null,
      salesOrderId: hint?.salesOrderId ?? null,
    });
  }

  const runIds = [...runMeta.keys()];
  if (runIds.length === 0) {
    return {
      summary: { runCount: 0, lineCount: 0, shortageLineCount: 0, from: from.toISOString(), to: to.toISOString() },
      rows: [] as MailroomDispatchReconciliationRow[],
    };
  }

  const runs = await prisma.deliveryRun.findMany({
    where: { companyId, projectId, id: { in: runIds } },
    select: { id: true, runNumber: true },
  });
  const runNumberById = new Map(runs.map((r) => [r.id, r.runNumber]));

  const challans = await prisma.deliveryChallan.findMany({
    where: { companyId, deliveryRunId: { in: runIds } },
    include: { lines: true },
  });

  const dcIds = challans.map((c) => c.id);
  const movements =
    dcIds.length > 0
      ? await prisma.stockMovement.findMany({
          where: {
            type: 'OUT',
            referenceType: 'DELIVERY_CHALLAN',
            referenceId: { in: dcIds },
          },
          select: { referenceId: true, resourceId: true, quantity: true },
        })
      : [];

  const stockOutByDcResource = new Map<string, number>();
  for (const mv of movements) {
    if (!mv.referenceId) continue;
    const key = `${mv.referenceId}::${mv.resourceId}`;
    stockOutByDcResource.set(key, (stockOutByDcResource.get(key) ?? 0) + Number(mv.quantity));
  }

  const unitPairs = challans.flatMap((dc) =>
    dc.lines.map((line) => ({ resourceId: line.resourceId, unit: line.unit })),
  );
  const unitFactors = await loadUnitFactors(companyId, unitPairs);

  const rows: MailroomDispatchReconciliationRow[] = [];

  for (const dc of challans) {
    const meta = dc.deliveryRunId ? runMeta.get(dc.deliveryRunId) : undefined;
    if (!meta || !dc.deliveryRunId) continue;

    const linesByResource = new Map<string, typeof dc.lines>();
    for (const line of dc.lines) {
      const bucket = linesByResource.get(line.resourceId) ?? [];
      bucket.push(line);
      linesByResource.set(line.resourceId, bucket);
    }

    for (const [resourceId, resourceLines] of linesByResource) {
      const stockKey = `${dc.id}::${resourceId}`;
      const totalStockOutBase = stockOutByDcResource.get(stockKey) ?? 0;
      const stockBaseByLine = splitStockOutBaseAcrossChallanResourceLines(
        resourceLines.map((line) => {
          const lineKey = line.salesOrderLineId ?? line.id;
          return {
            lineKey,
            dispatchQty: Number(line.quantity),
            unitFactor: unitFactors.get(unitFactorKey(line.resourceId, line.unit)) ?? 1,
          };
        }),
        totalStockOutBase,
      );

      for (const line of resourceLines) {
        const lineKey = line.salesOrderLineId ?? line.id;
        const dispatchQty = Number(line.quantity);
        const factor = unitFactors.get(unitFactorKey(line.resourceId, line.unit)) ?? 1;
        const stockOutBase = stockBaseByLine.get(lineKey) ?? 0;
        const { stockOutQty, shortageQty } = mailroomStockShortfallLineUnits(
          dispatchQty,
          stockOutBase,
          factor,
        );
        rows.push({
          externalDocumentId: meta.externalDocumentId,
          deliveryRunId: dc.deliveryRunId,
          runNumber: runNumberById.get(dc.deliveryRunId) ?? '',
          dispatchedAt: meta.dispatchedAt.toISOString(),
          dcId: dc.id,
          dcNumber: dc.dcNumber,
          salesOrderId: dc.salesOrderId ?? meta.salesOrderId,
          soNumber: meta.soNumber,
          customerName: dc.customerName ?? meta.customerName,
          salesOrderLineId: line.salesOrderLineId ?? '',
          itemName: line.itemName,
          unit: line.unit,
          resourceId: line.resourceId,
          dispatchQty,
          stockOutQty,
          shortageQty,
        });
      }
    }
  }

  rows.sort((a, b) => b.dispatchedAt.localeCompare(a.dispatchedAt));

  const shortageLineCount = rows.filter((r) => r.shortageQty > QTY_EPS).length;
  return {
    summary: {
      runCount: runIds.length,
      lineCount: rows.length,
      shortageLineCount,
      from: from.toISOString(),
      to: to.toISOString(),
    },
    rows,
  };
}

function csvCell(value: unknown): string {
  const text = value == null ? '' : String(value);
  return `"${text.replace(/"/g, '""')}"`;
}

export async function exportMailroomDispatchStockReconciliationCsv(
  companyId: string,
  userId: string,
  role: string,
  query?: MailroomDispatchReconciliationQuery,
): Promise<string> {
  const report = await getMailroomDispatchStockReconciliation(companyId, userId, role, query);
  const header = [
    'Dispatched At',
    'Run',
    'Challan',
    'SO',
    'Customer',
    'Item',
    'Unit',
    'Dispatch Qty',
    'Stock OUT Qty',
    'Shortage Qty',
  ];
  const lines = report.rows.map((r) => [
    r.dispatchedAt,
    r.runNumber,
    r.dcNumber,
    r.soNumber ?? '',
    r.customerName ?? '',
    r.itemName,
    r.unit,
    r.dispatchQty,
    r.stockOutQty,
    r.shortageQty,
  ]);
  return [header, ...lines].map((row) => row.map(csvCell).join(',')).join('\r\n');
}