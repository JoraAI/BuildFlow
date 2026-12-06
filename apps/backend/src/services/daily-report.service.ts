/**
 * BuildFlow - Daily Reports service.
 *
 * CRUD + calendar summary + material usage + S3 pre-signed photo uploads.
 */
import { prisma } from '../lib/prisma';
import { ApiError } from '../utils/errors';
import { recordAudit } from '../utils/audit';
import { getProject } from './project.service';
import { updateTaskProgress } from './task.service';
import { issueStockForDailyReport } from './procurement.service';
import { recordBoqMeasurement } from './boq.service';
import { resolveMaterialRate } from './material-rate.service';
import {
  buildS3Key,
  getPresignedUploadUrl,
  getPresignedDownloadUrl,
  keyToLogicalUrlForCompany,
  logicalUrlToKey,
} from '../lib/s3';
import { randomUUID } from 'crypto';
import type {
  CreateDailyReportInput,
  UpdateDailyReportInput,
} from '@buildflow/shared';
import { todayDateOnly } from '@buildflow/shared';

const reportInclude = {
  project: { select: { id: true, code: true, name: true } },
  reportedByUser: { select: { id: true, name: true } },
  materialUsages: {
    include: {
      resource: { select: { id: true, name: true, unit: true } },
      task: { select: { id: true, name: true } },
      boqItem: { select: { id: true, itemCode: true, description: true } },
    },
  },
  labourLines: {
    include: {
      resource: { select: { id: true, name: true, unit: true } },
      task: { select: { id: true, name: true } },
      boqItem: { select: { id: true, itemCode: true, description: true } },
    },
  },
  equipmentLines: {
    include: {
      resource: { select: { id: true, name: true, unit: true } },
      task: { select: { id: true, name: true } },
      boqItem: { select: { id: true, itemCode: true, description: true } },
    },
  },
  subcontractLines: {
    include: {
      workOrder: {
        select: { id: true, woNumber: true, subcontractor: { select: { id: true, name: true } } },
      },
    },
  },
  taskUpdates: { include: { task: { select: { id: true, name: true } } } },
} as const;

/* ------------------------------------------------------------------ */
/* Typed line helpers (labour / equipment) + cost snapshots            */
/* ------------------------------------------------------------------ */

type ReportLineLinks = { taskId?: string; boqItemId?: string };

const HOUR_UNITS = new Set(['hr', 'hrs', 'hour', 'hours', 'h']);
const isHourUnit = (unit: string) => HOUR_UNITS.has(unit.trim().toLowerCase());
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Server-resolved rate (project override -> BOQ -> estimate -> region -> catalog). Never blocks a report. */
async function snapshotRate(
  companyId: string,
  projectId: string,
  resourceId: string,
  boqItemId?: string,
): Promise<{ rate: number; source: string } | null> {
  try {
    const r = await resolveMaterialRate(companyId, projectId, resourceId, { boqItemId });
    return { rate: r.rate, source: r.source };
  } catch {
    return null;
  }
}

/** Labour cost quantity in the resource's unit: hour rates use hours, day rates use hours/8 (default 1 day). */
export function labourCostQuantity(unit: string, workers: number, hours?: number | null): number {
  if (isHourUnit(unit)) return workers * (hours ?? 8);
  return workers * (hours ? hours / 8 : 1);
}

async function assertLinesInProject(projectId: string, lines: ReportLineLinks[], label: string) {
  for (const l of lines) {
    if (l.boqItemId) {
      const boq = await prisma.bOQItem.findFirst({
        where: { id: l.boqItemId, projectId, isSuperseded: false },
        select: { id: true },
      });
      if (!boq) throw ApiError.badRequest(`${label} links to a BOQ item outside this project (or superseded).`);
    }
    if (l.taskId) {
      const task = await prisma.task.findFirst({ where: { id: l.taskId, projectId }, select: { id: true } });
      if (!task) throw ApiError.badRequest(`${label} links to a task outside this project.`);
    }
  }
}

/** Validate labour/equipment lines, then build create rows with a rate/cost snapshot. */
async function prepareTypedLines(
  companyId: string,
  projectId: string,
  labourLines: CreateDailyReportInput['labourLines'],
  equipmentLines: CreateDailyReportInput['equipmentLines'],
) {
  const labour = labourLines ?? [];
  const equipment = equipmentLines ?? [];
  await assertLinesInProject(projectId, labour, 'Labour line');
  await assertLinesInProject(projectId, equipment, 'Equipment line');

  const ids = [
    ...new Set([
      ...labour.map((l) => l.resourceId).filter((id): id is string => !!id),
      ...equipment.map((l) => l.resourceId),
    ]),
  ];
  const resources = ids.length
    ? await prisma.resource.findMany({
        where: { id: { in: ids }, companyId },
        select: { id: true, name: true, unit: true, type: true },
      })
    : [];
  const byId = new Map(resources.map((r) => [r.id, r]));

  const labourRows = [];
  for (const l of labour) {
    const res = l.resourceId ? byId.get(l.resourceId) : undefined;
    if (l.resourceId) {
      if (!res) throw ApiError.badRequest('Labour line references an unknown resource.');
      if (res.type !== 'LABOUR') {
        throw ApiError.badRequest(`${res.name} is a ${res.type.toLowerCase()} resource, not labour.`);
      }
    }
    const snap = res ? await snapshotRate(companyId, projectId, res.id, l.boqItemId) : null;
    const qty = labourCostQuantity(res?.unit ?? 'day', l.workersCount, l.hours);
    labourRows.push({
      resourceId: res?.id ?? null,
      trade: (l.trade ?? res?.name ?? 'Labour').trim(),
      workersCount: l.workersCount,
      hours: l.hours ?? null,
      rate: snap ? snap.rate : null,
      amount: snap ? round2(snap.rate * qty) : null,
      rateSource: snap?.source ?? null,
      taskId: l.taskId ?? null,
      boqItemId: l.boqItemId ?? null,
      notes: l.notes ?? null,
    });
  }

  const equipmentRows = [];
  for (const e of equipment) {
    const res = byId.get(e.resourceId);
    if (!res) throw ApiError.badRequest('Equipment line references an unknown resource.');
    if (res.type !== 'EQUIPMENT') {
      throw ApiError.badRequest(`${res.name} is a ${res.type.toLowerCase()} resource, not equipment.`);
    }
    const snap = await snapshotRate(companyId, projectId, res.id, e.boqItemId);
    equipmentRows.push({
      resourceId: res.id,
      quantity: e.quantity,
      fuelLitres: e.fuelLitres ?? null,
      rate: snap ? snap.rate : null,
      amount: snap ? round2(snap.rate * e.quantity) : null,
      rateSource: snap?.source ?? null,
      taskId: e.taskId ?? null,
      boqItemId: e.boqItemId ?? null,
      notes: e.notes ?? null,
    });
  }

  return { labourRows, equipmentRows };
}

/** Validate subcontract lines against active work orders on this project; snapshot description/unit. */
async function prepareSubcontractLines(
  companyId: string,
  projectId: string,
  lines: CreateDailyReportInput['subcontractLines'],
) {
  if (!lines?.length) return [];
  const woIds = [...new Set(lines.map((l) => l.workOrderId))];
  const wos = await prisma.subcontractWorkOrder.findMany({
    where: { id: { in: woIds }, projectId, companyId },
    include: { contractLines: true },
  });
  const byId = new Map(wos.map((w) => [w.id, w]));

  return lines.map((l) => {
    const wo = byId.get(l.workOrderId);
    if (!wo) throw ApiError.badRequest('Subcontract line references a work order outside this project.');
    if (wo.status !== 'ACTIVE') {
      throw ApiError.badRequest(`Work order ${wo.woNumber} is not active - cannot report work against it.`);
    }
    const contractLine = l.workOrderLineId ? wo.contractLines.find((c) => c.id === l.workOrderLineId) : undefined;
    if (l.workOrderLineId && !contractLine) {
      throw ApiError.badRequest(`Contract line does not belong to work order ${wo.woNumber}.`);
    }
    return {
      workOrderId: wo.id,
      workOrderLineId: contractLine?.id ?? null,
      description: (contractLine?.description ?? wo.scope).slice(0, 300),
      unit: contractLine?.unit ?? l.unit ?? 'Nos',
      quantity: l.quantity,
      notes: l.notes ?? null,
    };
  });
}

/** Rate/cost snapshot per material usage (same order as the input). */
async function snapshotMaterialLines(
  companyId: string,
  projectId: string,
  usages: NonNullable<CreateDailyReportInput['materialUsages']>,
) {
  return Promise.all(
    usages.map(async (m) => {
      const snap = await snapshotRate(companyId, projectId, m.resourceId, m.boqItemId);
      return {
        rate: snap ? snap.rate : null,
        amount: snap ? round2(snap.rate * m.quantityUsed) : null,
        rateSource: snap?.source ?? null,
      };
    }),
  );
}

/* ------------------------------------------------------------------ */
/* List (with optional date filters)                                   */
/* ------------------------------------------------------------------ */

export async function listReports(
  companyId: string,
  projectId: string,
  opts: { fromDate?: string; toDate?: string } = {},
) {
  await getProject(companyId, projectId);

  const where: Record<string, unknown> = { projectId };
  if (opts.fromDate || opts.toDate) {
    where.reportDate = {};
    if (opts.fromDate) (where.reportDate as Record<string, unknown>).gte = new Date(opts.fromDate);
    if (opts.toDate) (where.reportDate as Record<string, unknown>).lte = new Date(opts.toDate);
  }

  const reports = await prisma.dailyReport.findMany({
    where: where as never,
    include: reportInclude,
    orderBy: { reportDate: 'desc' },
  });

  return reports.map(serializeReport);
}

/* ------------------------------------------------------------------ */
/* Calendar view - which dates have reports                            */
/* ------------------------------------------------------------------ */

export async function getReportCalendar(
  companyId: string,
  projectId: string,
  month: string, // YYYY-MM
) {
  await getProject(companyId, projectId);

  const start = new Date(`${month}-01T00:00:00Z`);
  const end = new Date(start);
  end.setMonth(end.getMonth() + 1);

  const reports = await prisma.dailyReport.findMany({
    where: { projectId, reportDate: { gte: start, lt: end } },
    select: { reportDate: true, id: true },
    orderBy: { reportDate: 'asc' },
  });

  return reports.map((r) => ({
    id: r.id,
    date: r.reportDate.toISOString().slice(0, 10),
  }));
}

/* ------------------------------------------------------------------ */
/* Get single report                                                   */
/* ------------------------------------------------------------------ */

export async function getReport(companyId: string, reportId: string) {
  const report = await prisma.dailyReport.findFirst({
    where: { id: reportId, project: { companyId } },
    include: reportInclude,
  });
  if (!report) throw ApiError.notFound('Daily report not found');
  return serializeReport(report);
}

/* ------------------------------------------------------------------ */
/* Create                                                              */
/* ------------------------------------------------------------------ */

export async function createReport(
  companyId: string,
  userId: string,
  projectId: string,
  input: CreateDailyReportInput,
  ipAddress?: string,
  idempotencyKey?: string,
) {
  if (idempotencyKey) {
    const { redis } = await import('../lib/redis');
    const cached = await redis.get(`idempotency:report:${idempotencyKey}`);
    if (cached) return JSON.parse(cached) as ReturnType<typeof serializeReport>;
  }

  await getProject(companyId, projectId);

  // FIX (FIN-M6): Normalize reportDate to date-only (midnight UTC) so the
  // @@unique([projectId, reportDate]) constraint works correctly regardless
  // of the time component in the input. Previously a report at 2025-01-15T10:30
  // and one at 2025-01-15T14:00 would both pass the findFirst check but fail
  // the unique constraint at the DB level with a confusing error.
  const rawDate = new Date(input.reportDate);
  const reportDate = new Date(Date.UTC(rawDate.getUTCFullYear(), rawDate.getUTCMonth(), rawDate.getUTCDate()));
  const reportDateOnly = reportDate.toISOString().slice(0, 10);
  const today = todayDateOnly();
  if (reportDateOnly > today) {
    throw ApiError.badRequest('Cannot create a daily report for a future date');
  }

  // Enforce one report per project per day
  const existing = await prisma.dailyReport.findFirst({
    where: { projectId, reportDate },
    select: { id: true },
  });
  if (existing) {
    throw ApiError.conflict('A daily report already exists for this date');
  }

  const { materialUsages, labourLines, equipmentLines, subcontractLines, taskUpdates, deductStock, ...reportFields } = input;

  // Validate BOQ/task links and unit matches before writing so a failed
  // post-commit BOQ measurement cannot leave a report + stock deduct orphaned.
  if (materialUsages?.length) {
    for (const m of materialUsages) {
      if (m.boqItemId) {
        const boq = await prisma.bOQItem.findFirst({
          where: { id: m.boqItemId, projectId, isSuperseded: false },
          select: { id: true },
        });
        if (!boq) {
          throw ApiError.badRequest('Material usage links to a BOQ item outside this project (or superseded).');
        }
        if (m.postToBoqMeasurement) {
          const canPost = await assertMaterialUsageUnitsMatchBoq(companyId, m.resourceId, m.boqItemId);
          if (!canPost) {
            throw ApiError.badRequest(
              'Cannot post material quantity as BOQ measurement: material unit and BOQ unit differ. Record measurement on the BOQ tab instead, or clear "post to BOQ" for this line.',
            );
          }
        }
      }
      if (m.taskId) {
        const task = await prisma.task.findFirst({
          where: { id: m.taskId, projectId },
          select: { id: true },
        });
        if (!task) {
          throw ApiError.badRequest('Material usage links to a task outside this project.');
        }
      }
    }
  }

  const typed = await prepareTypedLines(companyId, projectId, labourLines, equipmentLines);
  const subcontractRows = await prepareSubcontractLines(companyId, projectId, subcontractLines);
  const materialSnaps = materialUsages?.length
    ? await snapshotMaterialLines(companyId, projectId, materialUsages)
    : [];
  // Default the headcount from labour lines when the supervisor didn't type one.
  const labourHeadcount = typed.labourRows.reduce((sum, l) => sum + l.workersCount, 0);

  let report = await prisma.$transaction(async (tx) => {
    const created = await tx.dailyReport.create({
      data: {
        projectId,
        reportedBy: userId,
        reportDate,
        weather: reportFields.weather,
        siteStatus: reportFields.siteStatus,
        workDone: reportFields.workDone,
        issues: reportFields.issues,
        photos: [],
        workersCount: reportFields.workersCount ?? labourHeadcount,
        materialUsages: materialUsages?.length
          ? {
              create: materialUsages.map((m, i) => ({
                resourceId: m.resourceId,
                quantityUsed: m.quantityUsed,
                notes: m.notes,
                taskId: m.taskId ?? null,
                boqItemId: m.boqItemId ?? null,
                rate: materialSnaps[i]?.rate ?? null,
                amount: materialSnaps[i]?.amount ?? null,
                rateSource: materialSnaps[i]?.rateSource ?? null,
              })),
            }
          : undefined,
        labourLines: typed.labourRows.length ? { create: typed.labourRows } : undefined,
        equipmentLines: typed.equipmentRows.length ? { create: typed.equipmentRows } : undefined,
        subcontractLines: subcontractRows.length ? { create: subcontractRows } : undefined,
        taskUpdates: taskUpdates?.length
          ? {
              create: taskUpdates.map((t) => ({
                taskId: t.taskId,
                progressPct: t.progressPct,
              })),
            }
          : undefined,
      },
      include: reportInclude,
    });

    if (deductStock && materialUsages?.length) {
      await issueStockForDailyReport(
        companyId,
        projectId,
        created.id,
        materialUsages.map((m) => ({ resourceId: m.resourceId, quantityUsed: m.quantityUsed })),
        tx,
        { strict: true },
      );
    }

    return created;
  });

  if (taskUpdates?.length) {
    for (const tu of taskUpdates) {
      await updateTaskProgress(companyId, userId, tu.taskId, tu.progressPct, ipAddress);
    }
  }

  if (materialUsages?.length && report.materialUsages?.length) {
    for (let i = 0; i < materialUsages.length; i++) {
      const input = materialUsages[i]!;
      const usageRow = report.materialUsages[i];
      if (input.postToBoqMeasurement && input.boqItemId && usageRow) {
        const canPost = await assertMaterialUsageUnitsMatchBoq(
          companyId,
          input.resourceId,
          input.boqItemId,
        );
        if (!canPost) {
          throw ApiError.badRequest(
            'Cannot post material quantity as BOQ measurement: material unit and BOQ unit differ. Record measurement on the BOQ tab instead, or clear "post to BOQ" for this line.',
          );
        }
        await recordBoqMeasurement(
          companyId,
          userId,
          input.boqItemId,
          {
            quantity: input.quantityUsed,
            notes: `From daily report ${report.reportDate.toISOString().slice(0, 10)}`,
          },
          ipAddress,
        );
        await prisma.materialUsage.update({
          where: { id: usageRow.id },
          data: { boqMeasurementPosted: true },
        });
      }
    }
    const refreshed = await prisma.dailyReport.findFirst({
      where: { id: report.id },
      include: reportInclude,
    });
    if (refreshed) {
      report = refreshed;
    }
  }

  await recordAudit({
    companyId,
    userId,
    action: 'CREATE',
    entityType: 'daily_report',
    entityId: report.id,
    newValue: { date: report.reportDate, projectId },
    ipAddress,
  });

  const serialized = serializeReport(report);
  const stockDeductionApplied = !!(deductStock && materialUsages?.length);
  const result = { ...serialized, stockDeductionApplied };

  if (idempotencyKey) {
    const { redis } = await import('../lib/redis');
    await redis.set(`idempotency:report:${idempotencyKey}`, JSON.stringify(result), 'EX', 86_400);
  }

  return result;
}

/* ------------------------------------------------------------------ */
/* Update (same day only)                                              */
/* ------------------------------------------------------------------ */

export async function updateReport(
  companyId: string,
  userId: string,
  reportId: string,
  input: UpdateDailyReportInput,
  ipAddress?: string,
) {
  const existing = await prisma.dailyReport.findFirst({
    where: { id: reportId, project: { companyId } },
    include: { materialUsages: true },
  });
  if (!existing) throw ApiError.notFound('Daily report not found');

  const { materialUsages, labourLines, equipmentLines, subcontractLines, ...reportFields } = input;

  const typed =
    labourLines !== undefined || equipmentLines !== undefined
      ? await prepareTypedLines(companyId, existing.projectId, labourLines, equipmentLines)
      : null;
  const subcontractRows =
    subcontractLines !== undefined
      ? await prepareSubcontractLines(companyId, existing.projectId, subcontractLines)
      : null;
  const materialSnaps = materialUsages?.length
    ? await snapshotMaterialLines(companyId, existing.projectId, materialUsages)
    : [];

  const updated = await prisma.dailyReport.update({
    where: { id: reportId },
    data: {
      ...(reportFields.weather !== undefined && { weather: reportFields.weather }),
      ...(reportFields.siteStatus !== undefined && { siteStatus: reportFields.siteStatus }),
      ...(reportFields.workDone !== undefined && { workDone: reportFields.workDone }),
      ...(reportFields.issues !== undefined && { issues: reportFields.issues }),
      ...(reportFields.workersCount !== undefined && { workersCount: reportFields.workersCount }),
    },
    include: reportInclude,
  });

  // Replace material usages if provided
  if (materialUsages !== undefined) {
    await prisma.materialUsage.deleteMany({ where: { dailyReportId: reportId } });
    if (materialUsages.length) {
      await prisma.materialUsage.createMany({
        data: materialUsages.map((m, i) => ({
          dailyReportId: reportId,
          resourceId: m.resourceId,
          quantityUsed: m.quantityUsed,
          notes: m.notes,
          taskId: m.taskId ?? null,
          boqItemId: m.boqItemId ?? null,
          rate: materialSnaps[i]?.rate ?? null,
          amount: materialSnaps[i]?.amount ?? null,
          rateSource: materialSnaps[i]?.rateSource ?? null,
        })),
      });
    }
  }

  // Replace labour / equipment lines when provided (omitted = untouched).
  if (typed && labourLines !== undefined) {
    await prisma.dailyReportLabourLine.deleteMany({ where: { dailyReportId: reportId } });
    if (typed.labourRows.length) {
      await prisma.dailyReportLabourLine.createMany({
        data: typed.labourRows.map((r) => ({ ...r, dailyReportId: reportId })),
      });
    }
  }
  if (subcontractRows) {
    await prisma.dailyReportSubcontractLine.deleteMany({ where: { dailyReportId: reportId } });
    if (subcontractRows.length) {
      await prisma.dailyReportSubcontractLine.createMany({
        data: subcontractRows.map((r) => ({ ...r, dailyReportId: reportId })),
      });
    }
  }
  if (typed && equipmentLines !== undefined) {
    await prisma.dailyReportEquipmentLine.deleteMany({ where: { dailyReportId: reportId } });
    if (typed.equipmentRows.length) {
      await prisma.dailyReportEquipmentLine.createMany({
        data: typed.equipmentRows.map((r) => ({ ...r, dailyReportId: reportId })),
      });
    }
  }

  await recordAudit({
    companyId,
    userId,
    action: 'UPDATE',
    entityType: 'daily_report',
    entityId: reportId,
    oldValue: { workDone: existing.workDone, workersCount: existing.workersCount },
    newValue: { workDone: updated.workDone, workersCount: updated.workersCount },
    ipAddress,
  });

  const refreshed = await prisma.dailyReport.findFirst({
    where: { id: reportId },
    include: reportInclude,
  });
  return serializeReport(refreshed ?? updated);
}

/* ------------------------------------------------------------------ */
/* Photo upload - pre-signed URL flow                                  */
/* ------------------------------------------------------------------ */

export async function createPhotoUploadUrl(
  companyId: string,
  userId: string,
  reportId: string,
  input: { filename: string; contentType: string },
) {
  const report = await prisma.dailyReport.findFirst({
    where: { id: reportId, project: { companyId } },
    select: { id: true, projectId: true },
  });
  if (!report) throw ApiError.notFound('Daily report not found');

  const ext = input.filename.split('.').pop() ?? 'jpg';
  const filename = `${randomUUID()}.${ext}`;
  const key = buildS3Key({
    companyId,
    entityType: 'daily-reports',
    projectId: report.projectId,
    filename,
  });

  const uploadUrl = await getPresignedUploadUrl({
    companyId,
    key,
    contentType: input.contentType,
  }).catch((err: unknown) => {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg === 'S3_NOT_CONFIGURED' || msg.includes('credentials')) {
      throw ApiError.unprocessable(
        'Photo uploads are not available - configure S3 storage in Settings → Integrations.',
      );
    }
    throw err;
  });

  await recordAudit({
    companyId,
    userId,
    action: 'CUSTOM',
    entityType: 'daily_report_photo_presign',
    entityId: reportId,
    newValue: { key },
  });

  return { key, uploadUrl };
}

export async function confirmPhotoUpload(
  companyId: string,
  userId: string,
  reportId: string,
  s3Keys: string[],
  ipAddress?: string,
) {
  const report = await prisma.dailyReport.findFirst({
    where: { id: reportId, project: { companyId } },
    select: { id: true, photos: true },
  });
  if (!report) throw ApiError.notFound('Daily report not found');

  const newPhotos = await Promise.all(
    s3Keys.map((k) => keyToLogicalUrlForCompany(companyId, k)),
  );
  const photos = [...report.photos, ...newPhotos].slice(0, 10); // max 10

  const updated = await prisma.dailyReport.update({
    where: { id: reportId },
    data: { photos },
    select: { photos: true },
  });

  await recordAudit({
    companyId,
    userId,
    action: 'UPDATE',
    entityType: 'daily_report_photos',
    entityId: reportId,
    newValue: { count: newPhotos.length },
    ipAddress,
  });

  return { photos: updated.photos };
}

/* ------------------------------------------------------------------ */
/* Resolve a stored logical S3 URL -> short-lived GET URL              */
/* ------------------------------------------------------------------ */

export async function resolvePhotoUrls(companyId: string, photos: string[]): Promise<string[]> {
  const urls: string[] = [];
  for (const p of photos) {
    const parsed = logicalUrlToKey(p);
    if (parsed) {
      try {
        urls.push(await getPresignedDownloadUrl({ companyId, key: parsed.key }));
      } catch {
        // Skip keys that are missing or not owned by this company.
      }
    }
  }
  return urls;
}

export async function postMaterialUsageToBoq(
  companyId: string,
  userId: string,
  usageId: string,
  ipAddress?: string,
) {
  const usage = await prisma.materialUsage.findFirst({
    where: { id: usageId, dailyReport: { project: { companyId } } },
    include: { dailyReport: { select: { reportDate: true } } },
  });
  if (!usage) throw ApiError.notFound('Material usage not found');
  if (!usage.boqItemId) throw ApiError.badRequest('Link this material usage to a BOQ line first');
  if (usage.boqMeasurementPosted) {
    throw ApiError.badRequest('Already posted to measurement book');
  }

  const canPost = await assertMaterialUsageUnitsMatchBoq(
    companyId,
    usage.resourceId,
    usage.boqItemId,
  );
  if (!canPost) {
    throw ApiError.badRequest(
      'Cannot post material quantity as BOQ measurement: material unit and BOQ unit differ. Record measurement on the BOQ tab instead.',
    );
  }

  await recordBoqMeasurement(
    companyId,
    userId,
    usage.boqItemId,
    {
      quantity: Number(usage.quantityUsed),
      notes: `From daily report ${usage.dailyReport.reportDate.toISOString().slice(0, 10)}`,
    },
    ipAddress,
  );

  await prisma.materialUsage.update({
    where: { id: usageId },
    data: { boqMeasurementPosted: true },
  });

  return { usageId, boqItemId: usage.boqItemId, posted: true };
}

/**
 * Only allow material qty → BOQ executedQty when units match (e.g. both cum).
 * Prevents bags of cement from inflating cubic-metre BOQ progress.
 */
async function assertMaterialUsageUnitsMatchBoq(
  companyId: string,
  resourceId: string,
  boqItemId: string,
): Promise<boolean> {
  const [resource, boq] = await Promise.all([
    prisma.resource.findFirst({
      where: { id: resourceId, companyId },
      select: { unit: true },
    }),
    prisma.bOQItem.findFirst({
      where: { id: boqItemId, project: { companyId } },
      select: { unit: true },
    }),
  ]);
  if (!resource || !boq) return false;
  const norm = (u: string) => u.trim().toLowerCase().replace(/\s+/g, '');
  return norm(resource.unit) === norm(boq.unit);
}

/* ------------------------------------------------------------------ */
/* Serializer - normalise Decimals + ISO dates                         */
/* ------------------------------------------------------------------ */

const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

function serializeReport<T extends { reportDate: Date }>(r: T) {
  const { reportDate, materialUsages, labourLines, equipmentLines, subcontractLines, ...rest } = r as T & {
    subcontractLines?: Array<Record<string, unknown>>;
    materialUsages?: Array<Record<string, unknown>>;
    labourLines?: Array<Record<string, unknown>>;
    equipmentLines?: Array<Record<string, unknown>>;
  };

  const materials = materialUsages?.map((m) => ({
    ...m,
    quantityUsed: Number(m.quantityUsed),
    rate: num(m.rate),
    amount: num(m.amount),
  }));
  const labour = labourLines?.map((l) => ({
    ...l,
    hours: num(l.hours),
    rate: num(l.rate),
    amount: num(l.amount),
  }));
  const equipment = equipmentLines?.map((e) => ({
    ...e,
    quantity: Number(e.quantity),
    fuelLitres: num(e.fuelLitres),
    rate: num(e.rate),
    amount: num(e.amount),
  }));

  const subcontract = subcontractLines?.map((c) => ({ ...c, quantity: Number(c.quantity) }));

  const sum = (rows?: Array<{ amount: number | null }>) =>
    round2((rows ?? []).reduce((t, x) => t + (x.amount ?? 0), 0));
  const costSummary = {
    materials: sum(materials as never),
    labour: sum(labour as never),
    equipment: sum(equipment as never),
    total: 0,
  };
  costSummary.total = round2(costSummary.materials + costSummary.labour + costSummary.equipment);

  return {
    ...rest,
    reportDate: reportDate.toISOString().slice(0, 10),
    ...(materials && { materialUsages: materials }),
    ...(labour && { labourLines: labour }),
    ...(equipment && { equipmentLines: equipment }),
    ...(subcontract && { subcontractLines: subcontract }),
    costSummary,
  } as Omit<T, 'reportDate' | 'materialUsages'> & {
    reportDate: string;
    materialUsages: Array<Record<string, unknown> & { quantityUsed: number; rate: number | null; amount: number | null }>;
    labourLines: Array<Record<string, unknown>>;
    equipmentLines: Array<Record<string, unknown>>;
    subcontractLines: Array<Record<string, unknown>>;
    costSummary: { materials: number; labour: number; equipment: number; total: number };
  };
}
