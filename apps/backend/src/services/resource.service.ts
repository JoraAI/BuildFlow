/**
 * BuildFlow - Resource service (master + price history).
 */
import { randomUUID } from 'crypto';
import { Prisma, Resource } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { ApiError } from '../utils/errors';
import { recordAudit } from '../utils/audit';
import { invalidateCache, invalidatePattern, cacheKeys, hashQuery } from '../utils/cache';
import { cacheGet, cacheSet } from '../lib/redis';
import {
  buildS3Key,
  getPresignedUploadUrl,
  getPresignedDownloadUrl,
  keyToLogicalUrlForCompany,
  logicalUrlToKey,
  putTenantObject,
  MAX_IMAGE_SIZE_BYTES,
} from '../lib/s3';
import type {
  CreateResourceInput,
  UpdateResourceInput,
  ResourceQueryInput,
  CreatePriceHistoryInput,
  ResourceImageUploadInput,
  ResourceImageDataUploadInput,
  BulkUpsertResourcesInput,
  BulkPriceUpdateInput,
} from '@buildflow/shared';
import {
  compareDateOnly,
  dateOnlyFromDate,
  parseDateOnlyToDate,
  todayDateOnly,
  normalizeUnitName,
} from '@buildflow/shared';
import {
  loadResourceUnits,
  loadResourceUnitsBatch,
  syncResourceUnits,
} from './company-unit.service';

// Resources change infrequently; cache list for 1 hour per offline-first spec.
const RESOURCE_LIST_TTL = 60 * 60;

/**
 * Batch/expiry tracking is Retailer-vertical only.
 * Manufacturer / Wholesaler / construction: always NONE (coerce; never 422 on edit).
 */
async function isRetailerInventoryCompany(companyId: string): Promise<boolean> {
  const company = await prisma.company.findUnique({
    where: { id: companyId },
    select: { subscriptionPlan: true, inventoryVertical: true },
  });
  return company?.subscriptionPlan === 'INVENTORY' && company?.inventoryVertical === 'RETAILER';
}

/** Resolve tracking mode for create/update — non-retailer always NONE. */
async function resolveTrackingMode(
  companyId: string,
  inputMode: string | undefined,
  opts?: { forCreate?: boolean },
): Promise<'NONE' | 'BATCH_EXPIRY' | undefined> {
  const retailer = await isRetailerInventoryCompany(companyId);
  if (!retailer) {
    // Manufacturer / Wholesaler / construction: never keep BATCH_EXPIRY.
    // Create always NONE; update always writes NONE so stale flags clear on save.
    return 'NONE';
  }
  if (inputMode === 'BATCH_EXPIRY') return 'BATCH_EXPIRY';
  if (inputMode === 'NONE') return 'NONE';
  if (opts?.forCreate) return 'NONE';
  return undefined;
}

async function usesRolePricing(companyId: string): Promise<boolean> {
  const company = await prisma.company.findUnique({
    where: { id: companyId },
    select: { inventoryVertical: true },
  });
  // Enterprise IM: wholesaler uses a single sell price (no Dist/Cust requirement).
  return company?.inventoryVertical === 'MANUFACTURER';
}

async function isManufacturerCompany(companyId: string): Promise<boolean> {
  const company = await prisma.company.findUnique({
    where: { id: companyId },
    select: { inventoryVertical: true },
  });
  return company?.inventoryVertical === 'MANUFACTURER';
}

/**
 * Manufacturer vertical may set FINISHED/MATERIAL; other companies strip/ignore.
 * Defaults new manufacturer items to MATERIAL when omitted.
 */
async function resolveManufactureItemKind(
  companyId: string,
  inputKind: 'FINISHED' | 'MATERIAL' | undefined,
  opts?: { forCreate?: boolean; existing?: 'FINISHED' | 'MATERIAL' | null },
): Promise<'FINISHED' | 'MATERIAL' | null | undefined> {
  const manufacturer = await isManufacturerCompany(companyId);
  if (!manufacturer) {
    // Non-manufacturer: never persist a kind (leave null / unchanged).
    if (opts?.forCreate) return null;
    return undefined;
  }
  if (inputKind === 'FINISHED' || inputKind === 'MATERIAL') return inputKind;
  if (opts?.forCreate) return 'MATERIAL';
  return undefined;
}

/**
 * Manufacturer: distributor + customer sell prices are mandatory;
 * catalog `rate` is kept in sync with customerRate for legacy dependents.
 */
function assertIceCreamRoleRates(opts: {
  distributorRate: number | null | undefined;
  customerRate: number | null | undefined;
  mrp: number | null | undefined;
}): { distributorRate: number; customerRate: number; rate: number } {
  if (opts.distributorRate == null || !Number.isFinite(opts.distributorRate) || opts.distributorRate < 0) {
    throw ApiError.unprocessable('Distributor sell price is required.');
  }
  if (opts.customerRate == null || !Number.isFinite(opts.customerRate) || opts.customerRate < 0) {
    throw ApiError.unprocessable('Customer sell price is required.');
  }
  const mrp = opts.mrp;
  if (mrp != null && mrp > 0) {
    if (opts.distributorRate > mrp) {
      throw ApiError.unprocessable('Distributor sell price cannot exceed MRP.');
    }
    if (opts.customerRate > mrp) {
      throw ApiError.unprocessable('Customer sell price cannot exceed MRP.');
    }
  }
  return {
    distributorRate: opts.distributorRate,
    customerRate: opts.customerRate,
    rate: opts.customerRate,
  };
}

/** Resolve stored imageUrl (https passthrough or s3:// → presigned GET). */
export async function resolveResourceImageUrl(
  companyId: string,
  imageUrl: string | null,
): Promise<string | null> {
  if (!imageUrl) return null;
  if (imageUrl.startsWith('http://') || imageUrl.startsWith('https://')) return imageUrl;
  const parsed = logicalUrlToKey(imageUrl);
  if (!parsed) return null;
  try {
    return await getPresignedDownloadUrl({ companyId, key: parsed.key });
  } catch {
    return null;
  }
}

async function serializeResource(companyId: string, resource: Resource) {
  const imageUrl = await resolveResourceImageUrl(companyId, resource.imageUrl);
  const units = await loadResourceUnits(resource.id);
  return { ...resource, imageUrl, units };
}

/** List view: batch units; skip S3 presign (client shows category placeholder unless URL is already https). */
async function serializeResourcesForList(_companyId: string, rows: Resource[]) {
  if (rows.length === 0) return [];
  const unitsById = await loadResourceUnitsBatch(rows.map((r) => r.id));
  return rows.map((resource) => {
    const imageUrl =
      resource.imageUrl?.startsWith('http://') || resource.imageUrl?.startsWith('https://')
        ? resource.imageUrl
        : null;
    return { ...resource, imageUrl, units: unitsById.get(resource.id) ?? [] };
  });
}

export async function createResourceImageUploadUrl(
  companyId: string,
  input: ResourceImageUploadInput,
) {
  const ext = input.filename.split('.').pop() ?? 'jpg';
  const filename = `${randomUUID()}.${ext}`;
  const key = buildS3Key({ companyId, entityType: 'resources', filename });
  const uploadUrl = await getPresignedUploadUrl({
    companyId,
    key,
    contentType: input.contentType,
  });
  const imageUrl = await keyToLogicalUrlForCompany(companyId, key);
  return { uploadUrl, imageUrl };
}

export async function uploadResourceImage(companyId: string, input: ResourceImageDataUploadInput) {
  const body = Buffer.from(input.dataBase64, 'base64');
  if (body.length === 0) throw ApiError.unprocessable('Photo data is empty.');
  if (body.length > MAX_IMAGE_SIZE_BYTES) {
    throw ApiError.unprocessable('Photo must be 5 MB or smaller.');
  }
  const ext =
    input.contentType === 'image/png'
      ? 'png'
      : input.contentType === 'image/webp'
        ? 'webp'
        : input.contentType === 'image/heic'
          ? 'heic'
          : 'jpg';
  const key = buildS3Key({ companyId, entityType: 'resources', filename: `${randomUUID()}.${ext}` });
  try {
    await putTenantObject({ companyId, key, body, contentType: input.contentType });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg === 'S3_NOT_CONFIGURED' || msg.includes('credentials')) {
      throw ApiError.unprocessable('Image storage is not configured on the server.');
    }
    const safe = msg.replace(/[\r\n]/g, ' ').slice(0, 180);
    throw ApiError.unprocessable(`Image storage rejected the photo: ${safe}`);
  }
  const imageUrl = await keyToLogicalUrlForCompany(companyId, key);
  return { imageUrl };
}

/* ------------------------------------------------------------------ */
/* Resource CRUD                                                       */
/* ------------------------------------------------------------------ */

export async function listResources(companyId: string, query: ResourceQueryInput) {
  const { page, limit, type, search, active, manufactureItemKind } = query;
  const where: Prisma.ResourceWhereInput = { companyId, isDeleted: false };
  if (type) where.type = type;
  if (active !== undefined) where.isActive = active === 'true';
  // Kind filter only applies for manufacturer companies.
  if (manufactureItemKind && (await isManufacturerCompany(companyId))) {
    where.manufactureItemKind = manufactureItemKind;
  }
  if (search) {
    const term = search.trim();
    const or: Prisma.ResourceWhereInput[] = [
      { name: { contains: term, mode: 'insensitive' } },
      { genericName: { contains: term, mode: 'insensitive' } },
      // INVENTORY_KIRANA_RETAIL_WHOLESALE (Phase 11.1): search by SKU / item
      // code / barcode - e.g. KIR-* template keys and printed barcodes.
      { sku: { contains: term, mode: 'insensitive' } },
      { itemCode: { contains: term, mode: 'insensitive' } },
      { barcode: { contains: term, mode: 'insensitive' } },
    ];
    // Category "Pipes" substring-matches "pipe" and floods accessory SKUs; defer
    // category/brand until the query is long enough to be intentional (mobile parity).
    if (term.length >= 5) {
      or.push(
        { category: { contains: term, mode: 'insensitive' } },
        { brandOrSpec: { contains: term, mode: 'insensitive' } },
      );
    }
    where.OR = or;
  }

  // Skip cache for search queries (each page is cached separately for infinite scroll).
  const cacheable = !search;
  const key = cacheKeys.resourcesList(
    companyId,
    hashQuery({ type, active, page, limit, manufactureItemKind }),
  );

  const loader = async () => {
    const [rows, total] = await Promise.all([
      prisma.resource.findMany({
        where,
        orderBy: [{ type: 'asc' }, { name: 'asc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.resource.count({ where }),
    ]);
    const serialized = await serializeResourcesForList(companyId, rows);
    return { rows: serialized, total, page, limit };
  };

  if (cacheable) {
    try {
      const cached = await cacheGet<{ rows: Awaited<ReturnType<typeof loader>>['rows']; total: number; page: number; limit: number }>(key);
      if (cached !== null && cached.total > 0) return cached;
    } catch {
      /* fail open */
    }
    const value = await loader();
    // Do not cache empty lists — bulk seed / SQL inserts bypass cache invalidation.
    if (value.total > 0) {
      try {
        await cacheSet(key, value, RESOURCE_LIST_TTL);
      } catch {
        /* fail open */
      }
    }
    return value;
  }
  return loader();
}

export async function getResource(companyId: string, id: string) {
  const resource = await prisma.resource.findFirst({
    where: { id, companyId, isDeleted: false },
  });
  if (!resource) throw ApiError.notFound('Resource not found');
  return serializeResource(companyId, resource);
}

export async function createResource(
  companyId: string,
  userId: string,
  input: CreateResourceInput,
  ipAddress?: string,
) {
  const iceCream = await usesRolePricing(companyId);
  let rate = input.rate;
  let distributorRate = input.distributorRate ?? null;
  let customerRate = input.customerRate ?? null;
  if (iceCream) {
    const role = assertIceCreamRoleRates({
      distributorRate: input.distributorRate,
      customerRate: input.customerRate,
      mrp: input.mrp,
    });
    rate = role.rate;
    distributorRate = role.distributorRate;
    customerRate = role.customerRate;
  } else if (input.mrp != null && input.mrp > 0 && input.rate > input.mrp) {
    throw ApiError.unprocessable('Selling price cannot exceed MRP.');
  }
  // INVENTORY_HORIZONTAL_PLATFORM (Phase 4.1): preferred vendor must belong to
  // the same company (FK only checks existence, not tenancy).
  if (input.preferredVendorId) {
    const vendor = await prisma.vendor.findFirst({
      where: { id: input.preferredVendorId, companyId },
      select: { id: true },
    });
    if (!vendor) throw ApiError.notFound('Vendor not found');
  }
  const trackingMode = await resolveTrackingMode(companyId, input.trackingMode, {
    forCreate: true,
  });
  const manufactureItemKind = await resolveManufactureItemKind(
    companyId,
    input.manufactureItemKind,
    { forCreate: true },
  );

  const baseUnit = normalizeUnitName(input.unit) || 'nos';
  const resource = await prisma.resource.create({
    data: {
      companyId,
      name: input.name,
      type: input.type,
      unit: baseUnit,
      rate,
      mrp: input.mrp ?? null,
      mrpUpdatedAt: input.mrp != null ? new Date() : null,
      // INVENTORY_KIRANA_RETAIL_WHOLESALE (Phase 11.7): vendor unit cost.
      costPrice: input.costPrice ?? null,
      distributorRate,
      customerRate,
      gstRate: input.gstRate ?? 0,
      hsnSacCode: input.hsnSacCode ?? null,
      brandOrSpec: input.brandOrSpec ?? null,
      genericName: input.genericName ?? null,
      category: input.category ?? null,
      imageUrl: input.imageUrl ?? null,
      // INVENTORY_HORIZONTAL_PLATFORM (Phase 1.2): optional item master fields.
      sku: input.sku ?? null,
      itemCode: input.itemCode ?? null,
      barcode: input.barcode ?? null,
      secondaryUnit: input.secondaryUnit ?? null,
      conversionFactor: input.conversionFactor ?? 1,
      reorderPoint: input.reorderPoint ?? 0,
      // INVENTORY_HORIZONTAL_PLATFORM (Phase 4.1): procurement automation.
      preferredVendorId: input.preferredVendorId ?? null,
      reorderQty: input.reorderQty ?? null,
      leadTimeDays: input.leadTimeDays ?? null,
      trackingMode: trackingMode ?? 'NONE',
      manufactureItemKind: manufactureItemKind ?? null,
      lastRateUpdatedAt: new Date(),
    },
  });

  await syncResourceUnits(companyId, resource.id, input.units, baseUnit);

  // Record initial price history
  await prisma.materialPriceHistory.create({
    data: {
      resourceId: resource.id,
      companyId,
      rate: resource.rate,
      effectiveDate: new Date(),
      notes: 'Initial rate',
      recordedBy: userId,
    },
  });

  await invalidatePattern(`cache:${companyId}:resources:*`);

  await recordAudit({
    companyId,
    userId,
    action: 'CREATE',
    entityType: 'resource',
    entityId: resource.id,
    newValue: { name: resource.name, rate: Number(resource.rate), costPrice: resource.costPrice == null ? null : Number(resource.costPrice) },
    ipAddress,
  });

  return serializeResource(companyId, resource);
}

export async function updateResource(
  companyId: string,
  userId: string,
  id: string,
  input: UpdateResourceInput,
  ipAddress?: string,
) {
  const existing = await getResource(companyId, id);
  const iceCream = await usesRolePricing(companyId);
  const effectiveMrp = input.mrp === undefined
    ? (existing.mrp == null ? null : Number(existing.mrp))
    : input.mrp;

  let nextRate = input.rate;
  let nextDistributorRate = input.distributorRate;
  let nextCustomerRate = input.customerRate;
  if (iceCream) {
    const role = assertIceCreamRoleRates({
      distributorRate:
        input.distributorRate !== undefined
          ? input.distributorRate
          : existing.distributorRate == null
            ? null
            : Number(existing.distributorRate),
      customerRate:
        input.customerRate !== undefined
          ? input.customerRate
          : existing.customerRate == null
            ? null
            : Number(existing.customerRate),
      mrp: effectiveMrp,
    });
    nextRate = role.rate;
    nextDistributorRate = role.distributorRate;
    nextCustomerRate = role.customerRate;
  } else {
    const effectiveRate = input.rate === undefined ? Number(existing.rate) : input.rate;
    if (effectiveMrp != null && effectiveMrp > 0 && effectiveRate > effectiveMrp) {
      throw ApiError.unprocessable('Selling price cannot exceed MRP.');
    }
  }

  // INVENTORY_HORIZONTAL_PLATFORM (Phase 4.1): validate preferred vendor tenancy.
  if (input.preferredVendorId) {
    const vendor = await prisma.vendor.findFirst({
      where: { id: input.preferredVendorId, companyId },
      select: { id: true },
    });
    if (!vendor) throw ApiError.notFound('Vendor not found');
  }
  const nextTrackingMode = await resolveTrackingMode(companyId, input.trackingMode);
  const nextManufactureItemKind = await resolveManufactureItemKind(
    companyId,
    input.manufactureItemKind,
  );

  // If rate changed, archive old rate to price history (handled separately by
  // price-history endpoint; here we just update the master).
  // FIX (EST-H7): Write a MaterialPriceHistory row when rate changes so
  // syncEffectiveResourceRate doesn't silently revert manual edits.
  const rateChanged =
    nextRate !== undefined && nextRate !== Number(existing.rate);
  const mrpChanged =
    input.mrp !== undefined &&
    (input.mrp === null ? existing.mrp != null : input.mrp !== Number(existing.mrp));

  const nextUnit =
    input.unit !== undefined ? normalizeUnitName(input.unit) || existing.unit : undefined;

  const updated = await prisma.resource.update({
    where: { id },
    data: {
      ...(input.name !== undefined && { name: input.name }),
      ...(input.type !== undefined && { type: input.type }),
      ...(nextUnit !== undefined && { unit: nextUnit }),
      ...(nextRate !== undefined && { rate: nextRate }),
      ...(input.mrp !== undefined && {
        mrp: input.mrp,
        mrpUpdatedAt: new Date(),
      }),
      // INVENTORY_KIRANA_RETAIL_WHOLESALE (Phase 11.7): vendor unit cost.
      ...(input.costPrice !== undefined && { costPrice: input.costPrice }),
      ...(nextDistributorRate !== undefined && { distributorRate: nextDistributorRate }),
      ...(nextCustomerRate !== undefined && { customerRate: nextCustomerRate }),
      ...(input.gstRate !== undefined && { gstRate: input.gstRate }),
      ...(input.hsnSacCode !== undefined && { hsnSacCode: input.hsnSacCode }),
      ...(input.brandOrSpec !== undefined && { brandOrSpec: input.brandOrSpec }),
      ...(input.genericName !== undefined && { genericName: input.genericName }),
      ...(input.category !== undefined && { category: input.category }),
      ...(input.imageUrl !== undefined && { imageUrl: input.imageUrl }),
      ...(input.sku !== undefined && { sku: input.sku }),
      ...(input.itemCode !== undefined && { itemCode: input.itemCode }),
      ...(input.barcode !== undefined && { barcode: input.barcode }),
      ...(input.secondaryUnit !== undefined && { secondaryUnit: input.secondaryUnit }),
      ...(input.conversionFactor !== undefined && { conversionFactor: input.conversionFactor }),
      ...(input.reorderPoint !== undefined && { reorderPoint: input.reorderPoint }),
      // INVENTORY_HORIZONTAL_PLATFORM (Phase 4.1): procurement automation fields.
      ...(input.preferredVendorId !== undefined && { preferredVendorId: input.preferredVendorId ?? null }),
      ...(input.reorderQty !== undefined && { reorderQty: input.reorderQty ?? null }),
      ...(input.leadTimeDays !== undefined && { leadTimeDays: input.leadTimeDays ?? null }),
      ...(nextTrackingMode !== undefined && { trackingMode: nextTrackingMode }),
      ...(nextManufactureItemKind !== undefined && { manufactureItemKind: nextManufactureItemKind }),
      ...(rateChanged && { lastRateUpdatedAt: new Date() }),
    },
  });

  if (input.units !== undefined || nextUnit !== undefined) {
    await syncResourceUnits(
      companyId,
      id,
      input.units,
      nextUnit ?? updated.unit,
    );
  }

  // FIX (EST-H7): Record the new rate in price history.
  if (rateChanged) {
    await prisma.materialPriceHistory.create({
      data: {
        resourceId: id,
        companyId,
        rate: input.rate!,
        effectiveDate: new Date(),
        notes: 'Rate updated via resource edit',
        recordedBy: userId,
      },
    });

  }

  // Resource mutation invalidates list cache + this item.
  await invalidatePattern(`cache:${companyId}:resources:*`);

  await recordAudit({
    companyId,
    userId,
    action: 'UPDATE',
    entityType: 'resource',
    entityId: id,
    oldValue: { name: existing.name, rate: Number(existing.rate), mrp: existing.mrp == null ? null : Number(existing.mrp), costPrice: (existing as unknown as { costPrice?: number | null }).costPrice ?? null },
    newValue: { name: updated.name, rate: Number(updated.rate), mrp: updated.mrp == null ? null : Number(updated.mrp), costPrice: updated.costPrice == null ? null : Number(updated.costPrice), mrpChanged },
    ipAddress,
  });

  return serializeResource(companyId, updated);
}

export async function deleteResource(
  companyId: string,
  userId: string,
  id: string,
  ipAddress?: string,
) {
  await getResource(companyId, id);

  // INVENTORY_UX_POLISH (§1.3): keep soft-delete available for historical usage.
  // Blocks only what would truly orphan/strand data:
  //   - rate-analysis components & estimate lines (live costing references)
  //   - non-zero on-hand stock
  //   - lines on OPEN indents (DRAFT/SUBMITTED, or APPROVED with zero POs,
  //     i.e. still eligible for a new PO). APPROVED indents that already have a
  //     PO are historical and do NOT block. Historical PO lines never block:
  //     FKs stay valid under soft-delete, so once stock is zero and no open
  //     indent lines remain, the material may be soft-deleted.
  const [openIndentLines, stockBalances] = await Promise.all([
    prisma.materialRequisitionLine.count({
      where: {
        resourceId: id,
        OR: [
          // Open in the approval workflow.
          { requisition: { status: { in: ['DRAFT', 'SUBMITTED'] } } },
          // Approved but still eligible for New PO (zero POs) = still "open".
          { requisition: { status: 'APPROVED', purchaseOrders: { none: {} } } },
        ],
      },
    }),
    // Non-zero on-hand stock cannot be deleted - it would orphan the balance.
    prisma.stockBalance.count({
      where: { resourceId: id, quantity: { gt: 0 } },
    }),
  ]);

  if (openIndentLines > 0 || stockBalances > 0) {
    const parts: string[] = [];
    if (openIndentLines > 0) parts.push(`${openIndentLines} open indent line(s)`);
    if (stockBalances > 0) parts.push(`on-hand stock (${stockBalances} item(s))`);
    throw ApiError.conflict(
      `Cannot delete this material - it is used in ${parts.join(' and ')}. Receive/use it first, then try again.`,
    );
  }

  // Soft delete
  await prisma.resource.update({ where: { id }, data: { isDeleted: true, isActive: false } });
  await invalidatePattern(`cache:${companyId}:resources:*`);
  await invalidateCache(cacheKeys.resource(companyId, id));
  await recordAudit({
    companyId,
    userId,
    action: 'DELETE',
    entityType: 'resource',
    entityId: id,
    ipAddress,
  });
}

/* ------------------------------------------------------------------ */
/* Price History                                                       */
/* ------------------------------------------------------------------ */

/** No-op on IM branch (rate analyses removed). */
async function flagStaleRateAnalyses(_resourceId: string) {
  /* construction ERP only */
}

/** Apply the latest due scheduled rate to the master resource record. */
async function syncEffectiveResourceRate(companyId: string, resourceId: string) {
  const todayDate = parseDateOnlyToDate(todayDateOnly());

  const latest = await prisma.materialPriceHistory.findFirst({
    where: {
      resourceId,
      companyId,
      effectiveDate: { lte: todayDate },
    },
    orderBy: [{ effectiveDate: 'desc' }, { createdAt: 'desc' }],
  });
  if (!latest) return;

  const resource = await prisma.resource.findFirst({ where: { id: resourceId, companyId } });
  if (!resource) return;

  const latestRate = Number(latest.rate);
  if (Number(resource.rate) === latestRate) return;

  await prisma.resource.update({
    where: { id: resourceId },
    data: { rate: latestRate, lastRateUpdatedAt: latest.effectiveDate },
  });
  await flagStaleRateAnalyses(resourceId);
  await invalidatePattern(`cache:${companyId}:resources:*`);
  await invalidatePattern(`cache:${companyId}:rate-analysis:*`);
}

export async function getPriceHistory(companyId: string, resourceId: string) {
  await syncEffectiveResourceRate(companyId, resourceId);
  await getResource(companyId, resourceId);

  const history = await prisma.materialPriceHistory.findMany({
    where: { resourceId, companyId },
    orderBy: { effectiveDate: 'desc' },
    include: { recordedByUser: { select: { name: true } } },
  });
  const today = todayDateOnly();

  return history.map((h) => {
    const effective = dateOnlyFromDate(h.effectiveDate);
    return {
      id: h.id,
      resourceId: h.resourceId,
      rate: Number(h.rate),
      effectiveDate: h.effectiveDate.toISOString(),
      isScheduled: compareDateOnly(effective, today) > 0,
      notes: h.notes,
      recordedBy: h.recordedBy,
      recordedByName: h.recordedByUser.name,
      createdAt: h.createdAt.toISOString(),
    };
  });
}

export async function addPriceHistory(
  companyId: string,
  userId: string,
  resourceId: string,
  input: CreatePriceHistoryInput,
  ipAddress?: string,
) {
  await syncEffectiveResourceRate(companyId, resourceId);
  const resource = await getResource(companyId, resourceId);

  const today = todayDateOnly();
  const effectiveDateOnly = input.effectiveDate;
  const todayDate = parseDateOnlyToDate(today);

  if (compareDateOnly(effectiveDateOnly, today) < 0) {
    throw ApiError.validation([
      { field: 'effectiveDate', message: 'Effective date cannot be in the past' },
    ]);
  }

  const pendingFuture = await prisma.materialPriceHistory.findFirst({
    where: {
      resourceId,
      companyId,
      effectiveDate: { gt: todayDate },
    },
    orderBy: { effectiveDate: 'asc' },
  });

  const effectiveDateObj = parseDateOnlyToDate(effectiveDateOnly);
  const isImmediate = compareDateOnly(effectiveDateOnly, today) <= 0;

  // One rate entry per material per effective date — update instead of inserting a duplicate.
  const existingSameDay = await prisma.materialPriceHistory.findFirst({
    where: {
      resourceId,
      companyId,
      effectiveDate: effectiveDateObj,
    },
  });

  if (existingSameDay) {
    const oldRate = Number(resource.rate);
    const entry = await prisma.materialPriceHistory.update({
      where: { id: existingSameDay.id },
      data: {
        rate: input.rate,
        notes: input.notes ?? existingSameDay.notes,
        recordedBy: userId,
      },
    });

    if (isImmediate) {
      await prisma.resource.update({
        where: { id: resourceId },
        data: { rate: input.rate, lastRateUpdatedAt: effectiveDateObj },
      });
      await flagStaleRateAnalyses(resourceId);
    }

    await invalidatePattern(`cache:${companyId}:resources:*`);
    if (isImmediate) {
      await invalidatePattern(`cache:${companyId}:rate-analysis:*`);
    }

    await recordAudit({
      companyId,
      userId,
      action: 'UPDATE',
      entityType: 'resource_price',
      entityId: resourceId,
      oldValue: { rate: oldRate, effectiveDate: effectiveDateOnly },
      newValue: { rate: input.rate, effectiveDate: effectiveDateOnly, updatedExisting: true },
      ipAddress,
    });

    return entry;
  }

  if (pendingFuture) {
    const pendingOn = dateOnlyFromDate(pendingFuture.effectiveDate);
    throw ApiError.validation([
      {
        field: 'effectiveDate',
        message: `A rate is already scheduled for ${pendingOn}. Wait until it takes effect before adding another.`,
      },
    ]);
  }

  const entry = await prisma.materialPriceHistory.create({
    data: {
      resourceId,
      companyId,
      rate: input.rate,
      effectiveDate: effectiveDateObj,
      notes: input.notes ?? null,
      recordedBy: userId,
    },
  });

  const oldRate = Number(resource.rate);

  if (isImmediate) {
    await prisma.resource.update({
      where: { id: resourceId },
      data: { rate: input.rate, lastRateUpdatedAt: effectiveDateObj },
    });
    await flagStaleRateAnalyses(resourceId);
  }

  await invalidatePattern(`cache:${companyId}:resources:*`);
  if (isImmediate) {
    await invalidatePattern(`cache:${companyId}:rate-analysis:*`);
  }

  await recordAudit({
    companyId,
    userId,
    action: 'UPDATE',
    entityType: 'resource_price',
    entityId: resourceId,
    oldValue: { rate: oldRate },
    newValue: isImmediate
      ? { rate: input.rate, effectiveDate: effectiveDateOnly }
      : { rate: input.rate, effectiveDate: effectiveDateOnly, scheduled: true },
    ipAddress,
  });

  return entry;
}

/* ------------------------------------------------------------------ */
/* Bulk Import                                                         */
/* ------------------------------------------------------------------ */

export async function importResources(
  companyId: string,
  userId: string,
  rows: CreateResourceInput[],
  ipAddress?: string,
) {
  const created: string[] = [];
  for (const row of rows) {
    const resource = await prisma.resource.create({
      data: {
        companyId,
        name: row.name,
        type: row.type,
        unit: row.unit,
        rate: row.rate,
        gstRate: row.gstRate ?? 0,
        hsnSacCode: row.hsnSacCode ?? null,
        brandOrSpec: row.brandOrSpec ?? null,
        category: row.category ?? null,
        imageUrl: row.imageUrl ?? null,
        lastRateUpdatedAt: new Date(),
      },
    });
    created.push(resource.id);
  }

  await invalidatePattern(`cache:${companyId}:resources:*`);

  await recordAudit({
    companyId,
    userId,
    action: 'CREATE',
    entityType: 'resource_batch',
    entityId: companyId,
    newValue: { count: created.length },
    ipAddress,
  });

  return { imported: created.length, ids: created };
}

/* ------------------------------------------------------------------ */
/* Bulk Upsert & Bulk Price Update                                     */
/* ------------------------------------------------------------------ */

/**
 * Bulk upsert resources by (companyId, name, type).
 * - Existing matches are updated (rate + all provided fields).
 * - Non-matches are created (and seeded with an initial price history row).
 * - Returns { created, updated, unchanged } counts + ids.
 */
export async function bulkUpsertResources(
  companyId: string,
  userId: string,
  rows: BulkUpsertResourcesInput['resources'],
  ipAddress?: string,
) {
  const created: string[] = [];
  const updated: string[] = [];
  const unchanged: string[] = [];
  const manufacturer = await isManufacturerCompany(companyId);

  for (const row of rows) {
    const existing = await prisma.resource.findFirst({
      where: { companyId, name: row.name, type: row.type, isDeleted: false },
    });
    const kindPatch =
      manufacturer && row.manufactureItemKind
        ? { manufactureItemKind: row.manufactureItemKind }
        : manufacturer && !existing
          ? { manufactureItemKind: 'MATERIAL' as const }
          : {};

    if (existing) {
      const rateChanged = row.rate !== Number(existing.rate);
      await prisma.resource.update({
        where: { id: existing.id },
        data: {
          name: row.name,
          type: row.type,
          unit: row.unit,
          rate: row.rate,
          gstRate: row.gstRate ?? Number(existing.gstRate),
          hsnSacCode: row.hsnSacCode ?? existing.hsnSacCode,
          brandOrSpec: row.brandOrSpec ?? existing.brandOrSpec,
          category: row.category ?? existing.category,
          imageUrl: row.imageUrl ?? existing.imageUrl,
          ...kindPatch,
          ...(rateChanged && { lastRateUpdatedAt: new Date() }),
        },
      });
      if (rateChanged) {
        // FIX (EST-H7): Write a MaterialPriceHistory row on rate change here too
        // (matching createResource / updateResource). Without this, opening the
        // price-history screen overwrites the bulk-updated rate with the latest
        // history rate via syncEffectiveResourceRate.
        await prisma.materialPriceHistory.create({
          data: {
            resourceId: existing.id,
            companyId,
            rate: row.rate,
            effectiveDate: new Date(),
            notes: 'Bulk upsert - rate updated',
            recordedBy: userId,
          },
        });
        await flagStaleRateAnalyses(existing.id);
        updated.push(existing.id);
      } else {
        unchanged.push(existing.id);
      }
    } else {
      const resource = await prisma.resource.create({
        data: {
          companyId,
          name: row.name,
          type: row.type,
          unit: row.unit,
          rate: row.rate,
          gstRate: row.gstRate ?? 0,
          hsnSacCode: row.hsnSacCode ?? null,
          brandOrSpec: row.brandOrSpec ?? null,
          category: row.category ?? null,
          imageUrl: row.imageUrl ?? null,
          ...kindPatch,
          lastRateUpdatedAt: new Date(),
        },
      });
      await prisma.materialPriceHistory.create({
        data: {
          resourceId: resource.id,
          companyId,
          rate: resource.rate,
          effectiveDate: new Date(),
          notes: 'Bulk upsert - initial rate',
          recordedBy: userId,
        },
      });
      created.push(resource.id);
    }
  }

  await invalidatePattern(`cache:${companyId}:resources:*`);
  await invalidatePattern(`cache:${companyId}:rate-analysis:*`);

  await recordAudit({
    companyId,
    userId,
    action: 'CUSTOM',
    entityType: 'resource_batch_upsert',
    entityId: companyId,
    newValue: { created: created.length, updated: updated.length, unchanged: unchanged.length },
    ipAddress,
  });

  return {
    created: created.length,
    updated: updated.length,
    unchanged: unchanged.length,
    createdIds: created,
    updatedIds: updated,
  };
}

/**
 * Bulk price update for resources (by id). Each change logs a
 * MaterialPriceHistory row and flags dependent rate analyses as stale.
 * `mode` = 'absolute' sets the new rate directly; 'percent' applies a relative
 * change (value may be negative for discounts).
 */
export async function bulkPriceUpdate(
  companyId: string,
  userId: string,
  input: BulkPriceUpdateInput,
  ipAddress?: string,
) {
  const effectiveDate = parseDateOnlyToDate(input.effectiveDate);
  const effectiveDateOnly = input.effectiveDate;
  const today = todayDateOnly();
  const isImmediate = compareDateOnly(effectiveDateOnly, today) <= 0;

  // Load all target resources in one shot.
  const ids = input.items.map((i: BulkPriceUpdateInput['items'][number]) => i.resourceId);
  const resources = await prisma.resource.findMany({
    where: { id: { in: ids }, companyId, isDeleted: false },
    select: { id: true, name: true, rate: true },
  });
  const byId = new Map(resources.map((r) => [r.id, r]));

  const applied: Array<{ resourceId: string; name: string; oldRate: number; newRate: number }> = [];
  const notFound: string[] = [];

  for (const item of input.items) {
    const resource = byId.get(item.resourceId);
    if (!resource) {
      notFound.push(item.resourceId);
      continue;
    }
    const oldRate = Number(resource.rate);
    const newRate =
      input.mode === 'percent'
        ? round2(oldRate * (1 + item.value / 100))
        : round2(item.value);

    if (newRate < 0) {
      throw ApiError.validation([
        {
          field: 'value',
          message: `Rate for "${resource.name}" would become negative (${newRate})`,
        },
      ]);
    }
    if (newRate === oldRate) continue; // no-op

    await prisma.materialPriceHistory.create({
      data: {
        resourceId: resource.id,
        companyId,
        rate: newRate,
        effectiveDate,
        notes: input.notes ?? `Bulk price update (${input.mode})`,
        recordedBy: userId,
      },
    });

    if (isImmediate) {
      await prisma.resource.update({
        where: { id: resource.id },
        data: { rate: newRate, lastRateUpdatedAt: effectiveDate },
      });
      await flagStaleRateAnalyses(resource.id);
    }
    applied.push({ resourceId: resource.id, name: resource.name, oldRate, newRate });
  }

  await invalidatePattern(`cache:${companyId}:resources:*`);
  if (isImmediate) {
    await invalidatePattern(`cache:${companyId}:rate-analysis:*`);
  }

  await recordAudit({
    companyId,
    userId,
    action: 'UPDATE',
    entityType: 'resource_price_batch',
    entityId: companyId,
    newValue: {
      mode: input.mode,
      count: applied.length,
      changes: applied.map((a) => ({
        resourceId: a.resourceId,
        name: a.name,
        oldRate: a.oldRate,
        newRate: a.newRate,
      })),
      ...(notFound.length > 0 ? { notFound } : {}),
    },
    ipAddress,
  });

  return {
    applied: applied.length,
    scheduled: isImmediate ? 0 : applied.length,
    notFound,
    changes: applied,
  };
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}
