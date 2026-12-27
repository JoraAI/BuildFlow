/**
 * Fast catalog refresh from prisma/data/sree-vijaya-catalog.json (no opening stock).
 *
 *   cd apps/backend && pnpm exec tsx prisma/sync-sreevijaya-catalog.ts
 */
import { PrismaClient, ResourceTrackingMode, ResourceType } from '@prisma/client';
import { readFileSync } from 'fs';
import { join } from 'path';

const COMPANY_NAME = 'Sree Vijaya Sales';

type CatalogItem = {
  name: string;
  unit: string;
  rate: number;
  costPrice: number;
  mrp: number;
  hsn: string;
  gstRate: number;
  category: string;
  sku: string;
  brandOrSpec: string;
  genericName?: string;
  reorderPoint?: number;
};

function roleRates(rate: number): { distributorRate: number; customerRate: number } {
  const distributorRate = Math.round(rate * 0.92 * 100) / 100;
  return { distributorRate, customerRate: rate };
}

const CREATE_MISSING = !process.argv.includes('--no-create-missing');
const UPDATE_BATCH = 50;
const CREATE_BATCH = 100;

function catalogLimitFromArgv(): number | undefined {
  const flag = process.argv.find((a) => a.startsWith('--limit='));
  if (flag) {
    const n = Number.parseInt(flag.slice('--limit='.length), 10);
    if (Number.isFinite(n) && n > 0) return n;
  }
  const env = process.env.SREE_VIJAYA_CATALOG_LIMIT;
  if (env) {
    const n = Number.parseInt(env, 10);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return undefined;
}

async function ensureReachableDatabaseUrl(): Promise<void> {
  const raw = process.env.DATABASE_URL;
  if (!raw) throw new Error('DATABASE_URL is required');
  const u = new URL(raw);
  const hostname = u.hostname;
  if (!hostname || hostname === 'localhost' || hostname === '127.0.0.1') return;
  const res = await fetch(
    `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(hostname)}&type=A`,
    { headers: { accept: 'application/dns-json' } },
  );
  const data = (await res.json()) as { Answer?: Array<{ type: number; data: string }> };
  const ip = data.Answer?.find((a) => a.type === 1)?.data;
  if (!ip) throw new Error(`Could not resolve ${hostname}`);
  u.hostname = ip;
  if (!u.searchParams.get('options')) {
    u.searchParams.set('options', `endpoint=${hostname.split('.')[0]}`);
  }
  if (!u.searchParams.get('sslmode')) u.searchParams.set('sslmode', 'require');
  process.env.DATABASE_URL = u.toString();
}

async function main(): Promise<void> {
  await ensureReachableDatabaseUrl();
  const catalogPath = join(__dirname, 'data/sree-vijaya-catalog.json');
  const allItems = JSON.parse(readFileSync(catalogPath, 'utf8')) as CatalogItem[];
  const limit = catalogLimitFromArgv();
  const catalog = limit ? allItems.slice(0, limit) : allItems;
  if (limit) {
    console.log(`Catalog limited to first ${catalog.length} of ${allItems.length} SKUs`);
  }
  const prisma = new PrismaClient();
  const started = Date.now();

  try {
    const company = await prisma.company.findFirst({
      where: { name: { equals: COMPANY_NAME, mode: 'insensitive' } },
    });
    if (!company) throw new Error(`Company not found: ${COMPANY_NAME}`);

    const existingRows = await prisma.resource.findMany({
      where: { companyId: company.id, type: ResourceType.MATERIAL },
      select: { sku: true },
    });
    const existingSkus = new Set(
      existingRows.map((r) => r.sku).filter((s): s is string => Boolean(s)),
    );

    const toUpdate: CatalogItem[] = [];
    const toCreate: CatalogItem[] = [];
    for (const item of catalog) {
      if (existingSkus.has(item.sku)) toUpdate.push(item);
      else if (CREATE_MISSING) toCreate.push(item);
    }

    let updated = 0;
    for (let i = 0; i < toUpdate.length; i += UPDATE_BATCH) {
      const batch = toUpdate.slice(i, i + UPDATE_BATCH);
      const now = new Date();
      await prisma.$transaction(
        batch.map((item) => {
          const { distributorRate, customerRate } = roleRates(item.rate);
          return prisma.resource.updateMany({
            where: { companyId: company.id, sku: item.sku, type: ResourceType.MATERIAL },
            data: {
              name: item.name,
              unit: item.unit,
              rate: item.rate,
              costPrice: item.costPrice,
              mrp: item.mrp,
              avgCost: item.costPrice,
              distributorRate,
              customerRate,
              brandOrSpec: item.brandOrSpec,
              genericName: item.genericName ?? null,
              hsnSacCode: item.hsn,
              gstRate: item.gstRate,
              category: item.category,
              itemCode: item.sku,
              reorderPoint: item.reorderPoint ?? 10,
              lastRateUpdatedAt: now,
            },
          });
        }),
      );
      updated += batch.length;
      const done = Math.min(i + UPDATE_BATCH, toUpdate.length);
      // eslint-disable-next-line no-console
      console.log(`  …updated ${done}/${toUpdate.length}`);
    }

    let created = 0;
    for (let i = 0; i < toCreate.length; i += CREATE_BATCH) {
      const batch = toCreate.slice(i, i + CREATE_BATCH);
      const now = new Date();
      const result = await prisma.resource.createMany({
        data: batch.map((item) => {
          const { distributorRate, customerRate } = roleRates(item.rate);
          return {
            companyId: company.id,
            type: ResourceType.MATERIAL,
            sku: item.sku,
            trackingMode: ResourceTrackingMode.NONE,
            name: item.name,
            unit: item.unit,
            rate: item.rate,
            costPrice: item.costPrice,
            mrp: item.mrp,
            avgCost: item.costPrice,
            distributorRate,
            customerRate,
            brandOrSpec: item.brandOrSpec,
            genericName: item.genericName ?? null,
            hsnSacCode: item.hsn,
            gstRate: item.gstRate,
            category: item.category,
            itemCode: item.sku,
            reorderPoint: item.reorderPoint ?? 10,
            lastRateUpdatedAt: now,
          };
        }),
        skipDuplicates: true,
      });
      created += result.count;
      const done = Math.min(i + CREATE_BATCH, toCreate.length);
      // eslint-disable-next-line no-console
      console.log(`  …created ${done}/${toCreate.length} (inserted ${created} so far)`);
    }

    const missing = CREATE_MISSING ? 0 : catalog.length - toUpdate.length;

    const bad = await prisma.resource.count({
      where: {
        companyId: company.id,
        type: ResourceType.MATERIAL,
        OR: [
          { genericName: { contains: ':etoN' } },
          { genericName: { contains: 'yltrohS' } },
          { genericName: { contains: 'gnicudortnI' } },
          { genericName: { contains: 'gnicudortn' } },
          { genericName: { equals: 'APPROVED' } },
        ],
      },
    });

    const total = await prisma.resource.count({
      where: { companyId: company.id, type: ResourceType.MATERIAL },
    });

    try {
      const { invalidatePattern } = await import('../src/utils/cache');
      await invalidatePattern(`cache:${company.id}:resources:*`);
      // eslint-disable-next-line no-console
      console.log('  Flushed Redis resource list cache');
    } catch {
      // eslint-disable-next-line no-console
      console.log('  (Redis flush skipped)');
    }

    const sec = ((Date.now() - started) / 1000).toFixed(1);
    // eslint-disable-next-line no-console
    console.log(
      `Done in ${sec}s — updated ${updated}, created ${created}, missing ${missing}, MATERIAL total ${total}, bad generic names: ${bad}`,
    );
  } finally {
    await prisma.$disconnect();
    process.exit(0);
  }
}

main().catch((e) => {
  // eslint-disable-next-line no-console
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});