/**
 * Multi-customer / multi-vehicle delivery runs (enterprise IM).
 */
import { randomUUID } from 'crypto';
import { prisma } from '../lib/prisma';
import { ApiError } from '../utils/errors';
import { assertProjectAccess } from '../middleware/project-access.middleware';
import { getDefaultProjectId } from './module-gate.service';
import { nextSequentialNumber, nextSequentialNumberTx } from '../lib/id-generator';
import { getOrCreateProjectStockLocation } from './procurement.service';
import { applyDispatchStockOut, markSalesOrdersDeliveredIfComplete } from './dispatch-stock.helper';
import { notifyLowStock, notifySalesOrderDispatchProgress } from './inventory-alerts.service';
import type { CreateDeliveryRunInput, UpdateDeliveryRunInput } from '@buildflow/shared';

async function resolveProject(companyId: string, userId: string, role: string) {
  const projectId = await getDefaultProjectId(companyId);
  if (!projectId) throw ApiError.forbidden('This feature is not available on your plan.');
  await assertProjectAccess(companyId, userId, role as never, projectId);
  return projectId;
}

const runInclude = {
  vehicles: true,
  lines: true,
  challans: { select: { id: true, dcNumber: true, customerName: true, status: true } },
} as const;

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

export async function listDeliveryRuns(companyId: string, userId: string, role: string) {
  const projectId = await resolveProject(companyId, userId, role);
  return prisma.deliveryRun.findMany({
    where: { companyId, projectId },
    orderBy: { createdAt: 'desc' },
    take: 100,
    include: runInclude,
  });
}

export async function getDeliveryRun(companyId: string, userId: string, role: string, id: string) {
  const projectId = await resolveProject(companyId, userId, role);
  const run = await prisma.deliveryRun.findFirst({
    where: { id, companyId, projectId },
    include: runInclude,
  });
  if (!run) throw ApiError.notFound('Delivery run not found');
  return run;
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

  const runNumber = await nextSequentialNumber(companyId, 'dr');
  return prisma.$transaction(async (tx) => {
    const run = await tx.deliveryRun.create({
      data: {
        id: randomUUID(),
        companyId,
        projectId,
        runNumber,
        status: 'DRAFT',
        runDate: input.runDate ?? new Date(),
        notes: input.notes?.trim() || null,
        createdBy: userId,
        updatedAt: new Date(),
      },
    });
    const vehicles = [];
    for (const v of input.vehicles) {
      vehicles.push(
        await tx.deliveryRunVehicle.create({
          data: {
            id: randomUUID(),
            deliveryRunId: run.id,
            code: v.code,
            label: v.label,
            driverName: v.driverName?.trim() || null,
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
        },
      });
    }
    return tx.deliveryRun.findUniqueOrThrow({ where: { id: run.id }, include: runInclude });
  });
}

export async function updateDeliveryRun(
  companyId: string,
  userId: string,
  role: string,
  id: string,
  input: UpdateDeliveryRunInput,
) {
  const projectId = await resolveProject(companyId, userId, role);
  const existing = await prisma.deliveryRun.findFirst({ where: { id, companyId, projectId } });
  if (!existing) throw ApiError.notFound('Delivery run not found');
  if (existing.status !== 'DRAFT') throw ApiError.badRequest('Only draft runs can be edited');

  const resolvedLines = await buildValidatedLines(companyId, input, id);

  return prisma.$transaction(async (tx) => {
    await tx.deliveryRunLine.deleteMany({ where: { deliveryRunId: id } });
    await tx.deliveryRunVehicle.deleteMany({ where: { deliveryRunId: id } });
    await tx.deliveryRun.update({
      where: { id },
      data: {
        runDate: input.runDate ?? existing.runDate,
        notes: input.notes?.trim() || null,
      },
    });
    const vehicles = [];
    for (const v of input.vehicles) {
      vehicles.push(
        await tx.deliveryRunVehicle.create({
          data: {
            id: randomUUID(),
            deliveryRunId: id,
            code: v.code,
            label: v.label,
            driverName: v.driverName?.trim() || null,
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
        },
      });
    }
    return tx.deliveryRun.findUniqueOrThrow({ where: { id }, include: runInclude });
  });
}

export async function cancelDeliveryRun(companyId: string, userId: string, role: string, id: string) {
  const run = await getDeliveryRun(companyId, userId, role, id);
  if (run.status !== 'DRAFT') throw ApiError.badRequest('Only draft runs can be cancelled');
  return prisma.deliveryRun.update({
    where: { id },
    data: { status: 'CANCELLED' },
    include: runInclude,
  });
}

export async function dispatchDeliveryRun(
  companyId: string,
  userId: string,
  role: string,
  id: string,
  opts?: { locationId?: string },
) {
  const projectId = await resolveProject(companyId, userId, role);
  const run = await prisma.deliveryRun.findFirst({
    where: { id, companyId, projectId },
    include: { vehicles: true, lines: true },
  });
  if (!run) throw ApiError.notFound('Delivery run not found');
  if (run.status !== 'DRAFT') throw ApiError.badRequest('Only draft runs can be dispatched');
  if (run.lines.length === 0) throw ApiError.badRequest('Add at least one line before dispatch');

  // Re-validate remaining against live delivered qty (no other draft reservation of self).
  for (const line of run.lines) {
    const { remaining } = await remainingForLine(companyId, line.salesOrderLineId, run.id);
    if (Number(line.quantity) > remaining + 0.0001) {
      throw ApiError.badRequest(
        `${line.itemName}: only ${remaining} remaining — refresh the run`,
      );
    }
  }

  const updated = await prisma.$transaction(async (tx) => {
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
          dispatchedAt: new Date(),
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
      for (const l of g.lines) soIds.push(l.salesOrderId);
    }

    await markSalesOrdersDeliveredIfComplete(tx, soIds);

    return tx.deliveryRun.update({
      where: { id: run.id },
      data: { status: 'DISPATCHED', dispatchedAt: new Date() },
      include: runInclude,
    });
  });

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

export async function deliverDeliveryRun(companyId: string, userId: string, role: string, id: string) {
  const projectId = await resolveProject(companyId, userId, role);
  const run = await prisma.deliveryRun.findFirst({
    where: { id, companyId, projectId },
    include: { challans: true },
  });
  if (!run) throw ApiError.notFound('Delivery run not found');
  if (run.status !== 'DISPATCHED') throw ApiError.badRequest('Only dispatched runs can be marked delivered');

  return prisma.$transaction(async (tx) => {
    await tx.deliveryChallan.updateMany({
      where: { deliveryRunId: id, status: 'DISPATCHED' },
      data: { status: 'DELIVERED', deliveredAt: new Date() },
    });
    return tx.deliveryRun.update({
      where: { id },
      data: { status: 'DELIVERED', deliveredAt: new Date() },
      include: runInclude,
    });
  });
}
