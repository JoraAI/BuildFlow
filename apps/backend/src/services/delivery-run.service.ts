/**
 * Multi-customer / multi-vehicle delivery runs (enterprise IM).
 */
import { randomUUID } from 'crypto';
import type { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { ApiError } from '../utils/errors';
import { assertProjectAccess } from '../middleware/project-access.middleware';
import { getDefaultProjectId } from './module-gate.service';
import { nextSequentialNumber, nextSequentialNumberTx } from '../lib/id-generator';
import { getOrCreateProjectStockLocation } from './procurement.service';
import { applyDispatchStockOut, markSalesOrdersDeliveredIfComplete } from './dispatch-stock.helper';
import { notifyLowStock, notifySalesOrderDispatchProgress } from './inventory-alerts.service';
import type {
  CreateDeliveryRunInput,
  DeliveryRunConflictsQuery,
  ListDeliveryRunsQuery,
  PatchDeliveryRunTransportInput,
  UpdateDeliveryRunInput,
} from '@buildflow/shared';
import { assertFleetVehicleForCompany } from './fleet-vehicle.service';
import { businessDateFromInstant, parseDateOnlyToDate } from '@buildflow/shared';

async function resolveProject(companyId: string, userId: string, role: string) {
  const projectId = await getDefaultProjectId(companyId);
  if (!projectId) throw ApiError.forbidden('This feature is not available on your plan.');
  await assertProjectAccess(companyId, userId, role as never, projectId);
  return projectId;
}

/** Neon/serverless: challans + stock OUT only — mailroom lane sync runs after commit. */
const DISPATCH_INTERACTIVE_TX = { maxWait: 15_000, timeout: 90_000 } as const;

const runInclude = {
  vehicles: { include: { fleetVehicle: true } },
  lines: true,
  challans: {
    select: {
      id: true,
      dcNumber: true,
      customerName: true,
      status: true,
      dispatchedAt: true,
      tentativeDeliveryAt: true,
      salesOrderId: true,
      invoice: { select: { id: true, invoiceNumber: true, status: true } },
    },
  },
} as const;

type RunWithOrderLines = { lines: Array<{ salesOrderId: string }> };

async function attachLineSoNumbers<T extends RunWithOrderLines>(runs: T[]) {
  const ids = [...new Set(runs.flatMap((run) => run.lines.map((line) => line.salesOrderId)))];
  const orders =
    ids.length === 0
      ? []
      : await prisma.salesOrder.findMany({
          where: { id: { in: ids } },
          select: { id: true, soNumber: true },
        });
  const soNumberById = new Map(orders.map((order) => [order.id, order.soNumber]));
  return runs.map((run) => ({
    ...run,
    lines: run.lines.map((line) => ({
      ...line,
      soNumber: soNumberById.get(line.salesOrderId) ?? '',
    })),
  }));
}

/** Exported for unit tests — true when [a0,a1] and [b0,b1] overlap (inclusive). */
export function tripTimeWindowsOverlap(a0: Date, a1: Date, b0: Date, b1: Date): boolean {
  return a0.getTime() <= b1.getTime() && b0.getTime() <= a1.getTime();
}

function vehicleTripWindow(
  v: {
    plannedDepartAt: Date | null;
    plannedReturnAt: Date | null;
  },
  lineEtas: Date[],
): { start: Date; end: Date } {
  const start = v.plannedDepartAt ?? lineEtas[0] ?? new Date();
  const end =
    v.plannedReturnAt ??
    (lineEtas.length > 0 ? new Date(Math.max(...lineEtas.map((d) => d.getTime()))) : new Date(start.getTime() + 4 * 3600000));
  if (end.getTime() < start.getTime()) {
    return { start, end: new Date(start.getTime() + 4 * 3600000) };
  }
  return { start, end };
}

async function vehicleInputRows(companyId: string, input: CreateDeliveryRunInput | UpdateDeliveryRunInput) {
  const rows = [];
  for (const v of input.vehicles) {
    let label = v.label.trim() || v.code;
    let driverName = v.driverName?.trim() || null;
    let transportMode = v.transportMode ?? 'OWN';
    let transporterName = v.transporterName?.trim() || null;
    if (v.fleetVehicleId) {
      const fleet = await assertFleetVehicleForCompany(companyId, v.fleetVehicleId);
      label = v.label.trim() || fleet.displayName?.trim() || fleet.registrationNumber;
      if (!driverName && fleet.defaultDriverName) driverName = fleet.defaultDriverName;
      if (fleet.ownership === 'HIRED_STANDING') {
        transportMode = 'THIRD_PARTY';
        if (!transporterName && fleet.transporterName) transporterName = fleet.transporterName;
      }
    }
    if (transportMode === 'THIRD_PARTY' && !transporterName) {
      throw ApiError.badRequest(`Transporter name required for hired transport on ${label}`);
    }
    rows.push({
      code: v.code,
      label,
      driverName,
      fleetVehicleId: v.fleetVehicleId ?? null,
      transportMode,
      transporterName,
      plannedDepartAt: v.plannedDepartAt ?? null,
      plannedReturnAt: v.plannedReturnAt ?? null,
    });
  }
  return rows;
}

/** Remaining shippable qty after delivered + other DRAFT run reservations. */
async function remainingForLine(
  companyId: string,
  salesOrderLineId: string,
  excludeRunId?: string,
): Promise<{ remaining: number; line: { id: string; salesOrderId: string; resourceId: string; itemName: string; unit: string; quantity: number; deliveredQty: number; rate: number; customerId: string | null; customerName: string; soNumber: string; soStatus: string } }> {
  const sol = await prisma.salesOrderLine.findFirst({
    where: { id: salesOrderLineId, salesOrder: { companyId } },
    include: {
      salesOrder: { select: { id: true, soNumber: true, status: true, customerId: true, customerName: true } },
    },
  });
  if (!sol) throw ApiError.notFound('Sales order line not found');
  const reserved = await prisma.deliveryRunLine.aggregate({
    where: {
      salesOrderLineId,
      deliveryRun: {
        companyId,
        status: 'DRAFT',
        ...(excludeRunId ? { id: { not: excludeRunId } } : {}),
      },
    },
    _sum: { quantity: true },
  });
  const reservedQty = Number(reserved._sum.quantity ?? 0);
  const remaining = Number(sol.quantity) - Number(sol.deliveredQty) - reservedQty;
  return {
    remaining,
    line: {
      id: sol.id,
      salesOrderId: sol.salesOrderId,
      resourceId: sol.resourceId,
      itemName: sol.itemName,
      unit: sol.unit,
      quantity: Number(sol.quantity),
      deliveredQty: Number(sol.deliveredQty),
      rate: Number(sol.rate),
      customerId: sol.salesOrder.customerId,
      customerName: sol.salesOrder.customerName,
      soNumber: sol.salesOrder.soNumber,
      soStatus: sol.salesOrder.status,
    },
  };
}

export async function listOpenShipments(companyId: string, userId: string, role: string) {
  const projectId = await resolveProject(companyId, userId, role);
  const orders = await prisma.salesOrder.findMany({
    where: { companyId, projectId, status: { in: ['CONFIRMED', 'DELIVERED'] } },
    include: { lines: true },
    orderBy: { createdAt: 'desc' },
    take: 200,
  });

  const draftReserved = await prisma.deliveryRunLine.groupBy({
    by: ['salesOrderLineId'],
    where: { deliveryRun: { companyId, status: 'DRAFT' } },
    _sum: { quantity: true },
  });
  const reservedMap = new Map(draftReserved.map((r) => [r.salesOrderLineId, Number(r._sum.quantity ?? 0)]));

  const rows: Array<{
    salesOrderId: string;
    soNumber: string;
    customerId: string | null;
    customerName: string;
    salesOrderLineId: string;
    resourceId: string;
    itemName: string;
    unit: string;
    orderedQty: number;
    deliveredQty: number;
    reservedQty: number;
    remainingQty: number;
    rate: number;
  }> = [];

  for (const so of orders) {
    if (so.status === 'DELIVERED') {
      // Still list if any line somehow has remainder (shouldn't), skip fully done.
    }
    for (const l of so.lines) {
      const reservedQty = reservedMap.get(l.id) ?? 0;
      const remainingQty = Number(l.quantity) - Number(l.deliveredQty) - reservedQty;
      if (remainingQty <= 0.0001) continue;
      if (so.status !== 'CONFIRMED' && remainingQty <= 0) continue;
      if (so.status !== 'CONFIRMED') continue;
      rows.push({
        salesOrderId: so.id,
        soNumber: so.soNumber,
        customerId: so.customerId,
        customerName: so.customerName,
        salesOrderLineId: l.id,
        resourceId: l.resourceId,
        itemName: l.itemName,
        unit: l.unit,
        orderedQty: Number(l.quantity),
        deliveredQty: Number(l.deliveredQty),
        reservedQty,
        remainingQty,
        rate: Number(l.rate),
      });
    }
  }
  return rows;
}

export type OpenShipmentRow = Awaited<ReturnType<typeof listOpenShipments>>[number];

/** Remaining qty for mailroom board rows — scoped to specific sales orders (accepted PO page). */
export async function listOpenShipmentsForBoard(
  companyId: string,
  _projectId: string,
  salesOrderIds: string[],
): Promise<OpenShipmentRow[]> {
  if (salesOrderIds.length === 0) return [];
  const uniqueSoIds = [...new Set(salesOrderIds)];
  const orders = await prisma.salesOrder.findMany({
    where: { companyId, id: { in: uniqueSoIds }, status: 'CONFIRMED' },
    include: { lines: true },
  });
  const lineIds = orders.flatMap((so) => so.lines.map((l) => l.id));
  const draftReserved =
    lineIds.length === 0
      ? []
      : await prisma.deliveryRunLine.groupBy({
          by: ['salesOrderLineId'],
          where: {
            salesOrderLineId: { in: lineIds },
            deliveryRun: { companyId, status: 'DRAFT' },
          },
          _sum: { quantity: true },
        });
  const reservedMap = new Map(draftReserved.map((r) => [r.salesOrderLineId, Number(r._sum.quantity ?? 0)]));

  const rows: OpenShipmentRow[] = [];
  for (const so of orders) {
    for (const l of so.lines) {
      const reservedQty = reservedMap.get(l.id) ?? 0;
      const remainingQty = Number(l.quantity) - Number(l.deliveredQty) - reservedQty;
      if (remainingQty <= 0.0001) continue;
      rows.push({
        salesOrderId: so.id,
        soNumber: so.soNumber,
        customerId: so.customerId,
        customerName: so.customerName,
        salesOrderLineId: l.id,
        resourceId: l.resourceId,
        itemName: l.itemName,
        unit: l.unit,
        orderedQty: Number(l.quantity),
        deliveredQty: Number(l.deliveredQty),
        reservedQty,
        remainingQty,
        rate: Number(l.rate),
      });
    }
  }
  return rows;
}

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

/** Record a dispatched trip for a draft challan dispatched outside the run builder (audit parity). */
export async function attachDispatchedChallanToTrip(
  tx: Tx,
  companyId: string,
  projectId: string,
  userId: string,
  dc: {
    id: string;
    dcNumber: string;
    customerId: string | null;
    customerName: string;
    salesOrderId: string | null;
    lines: Array<{
      salesOrderLineId: string | null;
      resourceId: string;
      itemName: string;
      unit: string;
      quantity: { toString(): string } | number;
      rate: { toString(): string } | number;
      batchCode: string | null;
    }>;
  },
): Promise<{ deliveryRunId: string; deliveryRunVehicleId: string; runNumber: string }> {
  const now = new Date();
  const runNumber = await nextSequentialNumberTx(tx, companyId, 'dr');
  const runId = randomUUID();
  const vehicleId = randomUUID();
  await tx.deliveryRun.create({
    data: {
      id: runId,
      companyId,
      projectId,
      runNumber,
      rideName: runNumber,
      status: 'DISPATCHED',
      runDate: now,
      notes: `Draft challan ${dc.dcNumber}`,
      dispatchedAt: now,
      createdBy: userId,
      updatedAt: now,
    },
  });
  await tx.deliveryRunVehicle.create({
    data: {
      id: vehicleId,
      deliveryRunId: runId,
      code: 'V1',
      label: 'Delivery',
      driverName: null,
    },
  });
  for (const line of dc.lines) {
    if (!line.salesOrderLineId) continue;
    const sol = await tx.salesOrderLine.findFirst({
      where: { id: line.salesOrderLineId },
      include: { salesOrder: { select: { id: true, customerId: true, customerName: true } } },
    });
    if (!sol) continue;
    await tx.deliveryRunLine.create({
      data: {
        id: randomUUID(),
        deliveryRunId: runId,
        vehicleId,
        salesOrderId: sol.salesOrderId,
        salesOrderLineId: line.salesOrderLineId,
        customerId: sol.salesOrder.customerId,
        customerName: sol.salesOrder.customerName,
        resourceId: line.resourceId,
        itemName: line.itemName,
        unit: line.unit,
        quantity: Number(line.quantity),
        rate: Number(line.rate),
        batchCode: line.batchCode,
      },
    });
  }
  return { deliveryRunId: runId, deliveryRunVehicleId: vehicleId, runNumber };
}

async function buildValidatedLines(
  companyId: string,
  input: CreateDeliveryRunInput | UpdateDeliveryRunInput,
  excludeRunId?: string,
) {
  const vehicleCodes = new Set(input.vehicles.map((v) => v.code));
  if (vehicleCodes.size !== input.vehicles.length) {
    throw ApiError.badRequest('Vehicle codes must be unique on the run');
  }
  for (const line of input.lines) {
    if (!vehicleCodes.has(line.vehicleCode)) {
      throw ApiError.badRequest(`Line references unknown vehicle code ${line.vehicleCode}`);
    }
  }

  const resolved = [];
  for (const raw of input.lines) {
    const { remaining, line } = await remainingForLine(companyId, raw.salesOrderLineId, excludeRunId);
    if (line.soStatus !== 'CONFIRMED') {
      throw ApiError.badRequest(`Sales order ${line.soNumber} must be CONFIRMED to ship`);
    }
    if (raw.quantity > remaining + 0.0001) {
      throw ApiError.badRequest(
        `${line.itemName} (${line.soNumber}): only ${remaining} remaining to ship`,
      );
    }
    resolved.push({
      salesOrderId: line.salesOrderId,
      salesOrderLineId: line.id,
      customerId: line.customerId,
      customerName: line.customerName,
      resourceId: line.resourceId,
      itemName: line.itemName,
      unit: line.unit,
      quantity: raw.quantity,
      rate: line.rate,
      batchCode: raw.batchCode ?? null,
      vehicleCode: raw.vehicleCode,
      tentativeDeliveryAt: raw.tentativeDeliveryAt ?? null,
    });
  }
  return resolved;
}

export async function createDeliveryRun(
  companyId: string,
  userId: string,
  role: string,
  input: CreateDeliveryRunInput,
) {
  const projectId = await resolveProject(companyId, userId, role);
  const resolvedLines = await buildValidatedLines(companyId, input);
  const vehicleRows = await vehicleInputRows(companyId, input);

  const runNumber = await nextSequentialNumber(companyId, 'dr');
  const created = await prisma.$transaction(async (tx) => {
    const run = await tx.deliveryRun.create({
      data: {
        id: randomUUID(),
        companyId,
        projectId,
        runNumber,
        rideName: input.rideName.trim(),
        status: 'DRAFT',
        runDate: input.runDate ? businessDateFromInstant(input.runDate) : businessDateFromInstant(),
        notes: input.notes?.trim() || null,
        createdBy: userId,
        updatedAt: new Date(),
      },
    });
    const vehicles = [];
    for (const v of vehicleRows) {
      vehicles.push(
        await tx.deliveryRunVehicle.create({
          data: {
            id: randomUUID(),
            deliveryRunId: run.id,
            code: v.code,
            label: v.label,
            driverName: v.driverName,
            fleetVehicleId: v.fleetVehicleId,
            transportMode: v.transportMode,
            transporterName: v.transporterName,
            plannedDepartAt: v.plannedDepartAt,
            plannedReturnAt: v.plannedReturnAt,
          },
        }),
      );
    }
    const byCode = new Map(vehicles.map((v) => [v.code, v]));
    for (const line of resolvedLines) {
      const vehicle = byCode.get(line.vehicleCode)!;
      await tx.deliveryRunLine.create({
        data: {
          id: randomUUID(),
          deliveryRunId: run.id,
          vehicleId: vehicle.id,
          salesOrderId: line.salesOrderId,
          salesOrderLineId: line.salesOrderLineId,
          customerId: line.customerId,
          customerName: line.customerName,
          resourceId: line.resourceId,
          itemName: line.itemName,
          unit: line.unit,
          quantity: line.quantity,
          rate: line.rate,
          batchCode: line.batchCode,
          tentativeDeliveryAt: line.tentativeDeliveryAt,
        },
      });
    }
    return tx.deliveryRun.findUniqueOrThrow({ where: { id: run.id }, include: runInclude });
  });
  const [withSo] = await attachLineSoNumbers([created]);
  return withSo!;
}

export async function dispatchDeliveryRun(
  companyId: string,
  userId: string,
  role: string,
  id: string,
  opts?: {
    locationId?: string;
    dispatchedAt?: Date;
    onDispatchTransaction?: (tx: Prisma.TransactionClient, runId: string) => Promise<void>;
    onDispatchAfterCommit?: (ctx: { runId: string; dispatchedAt: Date }) => Promise<void>;
  },
) {
  const projectId = await resolveProject(companyId, userId, role);
  const run = await prisma.deliveryRun.findFirst({
    where: { id, companyId, projectId },
    include: { vehicles: true, lines: true },
  });
  if (!run) throw ApiError.notFound('Delivery run not found');
  if (run.status !== 'DRAFT') throw ApiError.badRequest('Only draft runs can be dispatched');
  if (run.lines.length === 0) throw ApiError.badRequest('Add at least one line before dispatch');
  const rideVehicle = run.vehicles[0];
  if (!rideVehicle?.fleetVehicleId) {
    throw ApiError.badRequest('Assign a lorry on the ride board before starting this ride');
  }
  if (rideVehicle.transportMode === 'THIRD_PARTY' && !rideVehicle.transporterName?.trim()) {
    throw ApiError.badRequest('Transporter name required for hired transport');
  }

  // Re-validate remaining against live delivered qty (no other draft reservation of self).
  for (const line of run.lines) {
    const { remaining } = await remainingForLine(companyId, line.salesOrderLineId, run.id);
    if (Number(line.quantity) > remaining + 0.0001) {
      throw ApiError.badRequest(
        `${line.itemName}: only ${remaining} remaining — refresh the run`,
      );
    }
  }

  const dispatchedAt = opts?.dispatchedAt ?? new Date();
  const invoiceLinks: Array<{ salesOrderId: string | null; deliveryChallanId: string }> = [];

  const updated = await prisma.$transaction(async (tx) => {
    // Claim this draft inside the same transaction as challans and stock-out.
    // Concurrent dispatch requests serialize here; only one can transition it.
    const claimedRun = await tx.deliveryRun.updateMany({
      where: { id: run.id, companyId, projectId, status: 'DRAFT' },
      data: { status: 'DISPATCHED', dispatchedAt },
    });
    if (claimedRun.count !== 1) {
      throw ApiError.conflict('This delivery run has already been dispatched. Refresh the run.');
    }

    const location = await getOrCreateProjectStockLocation(companyId, projectId, tx, {
      locationId: opts?.locationId,
    });

    // Group by customer + vehicle for paperwork challans.
    type GroupKey = string;
    const groups = new Map<
      GroupKey,
      {
        customerId: string | null;
        customerName: string;
        vehicleId: string;
        salesOrderId: string | null;
        lines: typeof run.lines;
      }
    >();
    for (const line of run.lines) {
      const key = `${line.customerId ?? line.customerName}::${line.vehicleId}`;
      const g = groups.get(key) ?? {
        customerId: line.customerId,
        customerName: line.customerName,
        vehicleId: line.vehicleId,
        salesOrderId: line.salesOrderId,
        lines: [] as typeof run.lines,
      };
      // If mixed SOs for same customer+vehicle, keep salesOrderId null on challan.
      if (g.lines.length > 0 && g.salesOrderId !== line.salesOrderId) {
        g.salesOrderId = null;
      }
      g.lines.push(line);
      groups.set(key, g);
    }

    const soIds: string[] = [];
    for (const g of groups.values()) {
      const stopEtas = g.lines
        .map((l) => l.tentativeDeliveryAt)
        .filter((d): d is Date => Boolean(d));
      const tentativeDeliveryAt =
        stopEtas.length > 0
          ? new Date(Math.min(...stopEtas.map((d) => d.getTime())))
          : null;
      const dcNumber = await nextSequentialNumberTx(tx, companyId, 'dc');
      const dc = await tx.deliveryChallan.create({
        data: {
          id: randomUUID(),
          companyId,
          projectId,
          dcNumber,
          salesOrderId: g.salesOrderId,
          customerId: g.customerId,
          customerName: g.customerName,
          status: 'DISPATCHED',
          dispatchedAt,
          tentativeDeliveryAt,
          notes: `Delivery run ${run.runNumber}`,
          createdBy: userId,
          deliveryRunId: run.id,
          deliveryRunVehicleId: g.vehicleId,
          lines: {
            create: g.lines.map((l) => ({
              id: randomUUID(),
              salesOrderLineId: l.salesOrderLineId,
              resourceId: l.resourceId,
              itemName: l.itemName,
              unit: l.unit,
              quantity: l.quantity,
              rate: l.rate,
              batchCode: l.batchCode,
            })),
          },
        },
        include: { lines: true },
      });

      await applyDispatchStockOut(tx, {
        companyId,
        locationId: location.id,
        referenceType: 'DELIVERY_CHALLAN',
        referenceId: dc.id,
        referenceLabel: `Dispatch ${dc.dcNumber} (run ${run.runNumber})`,
        lines: dc.lines.map((line) => ({
          resourceId: line.resourceId,
          itemName: line.itemName,
          unit: line.unit,
          quantity: Number(line.quantity),
          salesOrderLineId: line.salesOrderLineId,
          batchCode: line.batchCode,
        })),
      });
      invoiceLinks.push({ salesOrderId: g.salesOrderId, deliveryChallanId: dc.id });
      for (const l of g.lines) soIds.push(l.salesOrderId);
    }

    if (opts?.onDispatchTransaction) await opts.onDispatchTransaction(tx, run.id);

    await markSalesOrdersDeliveredIfComplete(tx, soIds);

    return tx.deliveryRun.findUniqueOrThrow({ where: { id: run.id }, include: runInclude });
  }, DISPATCH_INTERACTIVE_TX);

  // Dispatch stock is already committed — never fail the HTTP response on best-effort follow-ups.
  if (opts?.onDispatchAfterCommit) {
    try {
      await opts.onDispatchAfterCommit({ runId: run.id, dispatchedAt });
    } catch (err) {
      console.error('[dispatchDeliveryRun] mailroom post-dispatch failed', {
        runId: run.id,
        companyId,
        err,
      });
    }
  }

  const { attachCheckoutMailroomInvoiceMovements } = await import('./invoice.service');
  for (const link of invoiceLinks) {
    await prisma.$transaction(async (tx) => {
      await attachCheckoutMailroomInvoiceMovements(
        tx,
        companyId,
        link.salesOrderId,
        link.deliveryChallanId,
      );
    });
  }

  try {
    const resourceIds = [...new Set(run.lines.map((l) => l.resourceId))];
    const [resources, balances] = await Promise.all([
      prisma.resource.findMany({
        where: { id: { in: resourceIds }, companyId },
        select: { id: true, name: true, unit: true, reorderPoint: true },
      }),
      prisma.stockBalance.findMany({
        where: { location: { companyId, projectId }, resourceId: { in: resourceIds } },
        select: { resourceId: true, quantity: true },
      }),
    ]);
    const onHand = new Map<string, number>();
    for (const b of balances) {
      onHand.set(b.resourceId, (onHand.get(b.resourceId) ?? 0) + Number(b.quantity));
    }
    void notifyLowStock(
      companyId,
      resources.map((r) => ({
        resourceId: r.id,
        name: r.name,
        unit: r.unit,
        onHand: onHand.get(r.id) ?? 0,
        reorderPoint: Number(r.reorderPoint ?? 0),
      })),
    );
  } catch {
    /* non-fatal */
  }

  const affectedSoIds = [...new Set(run.lines.map((l) => l.salesOrderId))];
  for (const soId of affectedSoIds) {
    void notifySalesOrderDispatchProgress(companyId, soId);
  }

  return updated;
}

export async function listDeliveryRuns(
  companyId: string,
  userId: string,
  role: string,
  query: ListDeliveryRunsQuery,
) {
  const projectId = await resolveProject(companyId, userId, role);
  const from = query.from ? parseDateOnlyToDate(query.from) : undefined;
  const to = query.to ? parseDateOnlyToDate(query.to) : undefined;
  const runs = await prisma.deliveryRun.findMany({
    where: {
      companyId,
      projectId,
      ...(query.status ? { status: query.status } : {}),
      ...(from || to
        ? {
            runDate: {
              ...(from ? { gte: from } : {}),
              ...(to ? { lte: to } : {}),
            },
          }
        : {}),
    },
    orderBy: [{ runDate: 'desc' }, { createdAt: 'desc' }],
    include: runInclude,
    take: 100,
  });
  return attachLineSoNumbers(runs);
}

export async function getDeliveryRun(
  companyId: string,
  userId: string,
  role: string,
  id: string,
) {
  const projectId = await resolveProject(companyId, userId, role);
  const run = await prisma.deliveryRun.findFirst({
    where: { id, companyId, projectId },
    include: runInclude,
  });
  if (!run) throw ApiError.notFound('Delivery run not found');
  const [withNumbers] = await attachLineSoNumbers([run]);
  return withNumbers!;
}

export async function patchDeliveryRunTransport(
  companyId: string,
  userId: string,
  role: string,
  id: string,
  input: PatchDeliveryRunTransportInput,
) {
  const projectId = await resolveProject(companyId, userId, role);
  const run = await prisma.deliveryRun.findFirst({
    where: { id, companyId, projectId },
    include: { vehicles: { orderBy: { code: 'asc' }, take: 1 } },
  });
  if (!run) throw ApiError.notFound('Delivery run not found');
  if (run.status !== 'DRAFT') {
    throw ApiError.badRequest('Only draft rides can be edited');
  }
  const vehicle = run.vehicles[0];
  if (!vehicle) throw ApiError.badRequest('Ride has no lorry row');

  let label = input.label?.trim() || vehicle.label;
  let driverName =
    input.driverName !== undefined ? input.driverName?.trim() || null : vehicle.driverName;
  let transportMode = input.transportMode ?? vehicle.transportMode;
  let transporterName =
    input.transporterName !== undefined
      ? input.transporterName?.trim() || null
      : vehicle.transporterName;
  let fleetVehicleId = input.fleetVehicleId ?? vehicle.fleetVehicleId;

  if (input.fleetVehicleId) {
    const fleet = await assertFleetVehicleForCompany(companyId, input.fleetVehicleId);
    label = input.label?.trim() || fleet.displayName?.trim() || fleet.registrationNumber;
    if (input.driverName === undefined && fleet.defaultDriverName) driverName = fleet.defaultDriverName;
    if (fleet.ownership === 'HIRED_STANDING') {
      transportMode = 'THIRD_PARTY';
      if (input.transporterName === undefined && fleet.transporterName) {
        transporterName = fleet.transporterName;
      }
    }
  }
  if (transportMode === 'THIRD_PARTY' && !transporterName) {
    throw ApiError.badRequest('Transporter name required for hired transport');
  }

  await prisma.deliveryRunVehicle.update({
    where: { id: vehicle.id },
    data: {
      label,
      driverName,
      fleetVehicleId,
      transportMode,
      transporterName,
      plannedDepartAt: input.plannedDepartAt ?? vehicle.plannedDepartAt,
    },
  });
  return getDeliveryRun(companyId, userId, role, id);
}

export async function updateDeliveryRun(
  companyId: string,
  userId: string,
  role: string,
  id: string,
  input: UpdateDeliveryRunInput,
) {
  const projectId = await resolveProject(companyId, userId, role);
  const existing = await prisma.deliveryRun.findFirst({
    where: { id, companyId, projectId },
  });
  if (!existing) throw ApiError.notFound('Delivery run not found');
  if (existing.status !== 'DRAFT') {
    throw ApiError.badRequest('Only draft rides can be edited');
  }

  const resolvedLines = await buildValidatedLines(companyId, input, id);
  const vehicleRows = await vehicleInputRows(companyId, input);

  const updated = await prisma.$transaction(async (tx) => {
    await tx.deliveryRunLine.deleteMany({ where: { deliveryRunId: id } });
    await tx.deliveryRunVehicle.deleteMany({ where: { deliveryRunId: id } });
    await tx.deliveryRun.update({
      where: { id },
      data: {
        runDate: input.runDate ?? existing.runDate,
        notes: input.notes?.trim() || null,
        updatedAt: new Date(),
      },
    });
    const vehicles = [];
    for (const v of vehicleRows) {
      vehicles.push(
        await tx.deliveryRunVehicle.create({
          data: {
            id: randomUUID(),
            deliveryRunId: id,
            code: v.code,
            label: v.label,
            driverName: v.driverName,
            fleetVehicleId: v.fleetVehicleId,
            transportMode: v.transportMode,
            transporterName: v.transporterName,
            plannedDepartAt: v.plannedDepartAt,
            plannedReturnAt: v.plannedReturnAt,
          },
        }),
      );
    }
    const byCode = new Map(vehicles.map((v) => [v.code, v]));
    for (const line of resolvedLines) {
      const vehicle = byCode.get(line.vehicleCode)!;
      await tx.deliveryRunLine.create({
        data: {
          id: randomUUID(),
          deliveryRunId: id,
          vehicleId: vehicle.id,
          salesOrderId: line.salesOrderId,
          salesOrderLineId: line.salesOrderLineId,
          customerId: line.customerId,
          customerName: line.customerName,
          resourceId: line.resourceId,
          itemName: line.itemName,
          unit: line.unit,
          quantity: line.quantity,
          rate: line.rate,
          batchCode: line.batchCode,
          tentativeDeliveryAt: line.tentativeDeliveryAt,
        },
      });
    }
    return tx.deliveryRun.findUniqueOrThrow({ where: { id }, include: runInclude });
  });
  const [withSo] = await attachLineSoNumbers([updated]);
  return withSo!;
}

export async function cancelDeliveryRun(
  companyId: string,
  userId: string,
  role: string,
  id: string,
) {
  const projectId = await resolveProject(companyId, userId, role);
  const run = await prisma.deliveryRun.findFirst({ where: { id, companyId, projectId } });
  if (!run) throw ApiError.notFound('Delivery run not found');
  if (run.status !== 'DRAFT') throw ApiError.badRequest('Only draft trips can be cancelled');
  return prisma.deliveryRun.update({
    where: { id },
    data: { status: 'CANCELLED', updatedAt: new Date() },
    include: runInclude,
  });
}

export async function listDeliveryRunConflicts(
  companyId: string,
  userId: string,
  role: string,
  query: DeliveryRunConflictsQuery,
) {
  const projectId = await resolveProject(companyId, userId, role);
  await assertFleetVehicleForCompany(companyId, query.fleetVehicleId);
  const probeStart = query.from;
  const probeEnd = query.to;

  const runs = await prisma.deliveryRun.findMany({
    where: {
      companyId,
      projectId,
      status: { in: ['DRAFT', 'DISPATCHED'] },
      ...(query.excludeRunId ? { id: { not: query.excludeRunId } } : {}),
      vehicles: { some: { fleetVehicleId: query.fleetVehicleId } },
    },
    include: {
      vehicles: { where: { fleetVehicleId: query.fleetVehicleId } },
      lines: true,
    },
  });

  const conflicts: Array<{
    runId: string;
    runNumber: string;
    status: string;
    windowStart: string;
    windowEnd: string;
  }> = [];

  for (const run of runs) {
    for (const v of run.vehicles) {
      const lineEtas = run.lines
        .filter((l) => l.vehicleId === v.id)
        .map((l) => l.tentativeDeliveryAt)
        .filter((d): d is Date => Boolean(d));
      const w = vehicleTripWindow(v, lineEtas);
      if (tripTimeWindowsOverlap(probeStart, probeEnd, w.start, w.end)) {
        conflicts.push({
          runId: run.id,
          runNumber: run.runNumber,
          status: run.status,
          windowStart: w.start.toISOString(),
          windowEnd: w.end.toISOString(),
        });
      }
    }
  }
  return conflicts;
}
