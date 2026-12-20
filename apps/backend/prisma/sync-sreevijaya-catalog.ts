/**
 * Fast catalog refresh from prisma/data/sree-vijaya-catalog.json (no opening stock).
 *
 *   cd apps/backend && pnpm exec tsx prisma/sync-sreevijaya-catalog.ts
 */
import { PrismaClient, ResourceType } from '@prisma/client';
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
};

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
  const catalog = JSON.parse(readFileSync(catalogPath, 'utf8')) as CatalogItem[];
  const prisma = new PrismaClient();
  const started = Date.now();

  try {
    const company = await prisma.company.findFirst({
      where: { name: { equals: COMPANY_NAME, mode: 'insensitive' } },
    });
    if (!company) throw new Error(`Company not found: ${COMPANY_NAME}`);

    let updated = 0;
    let missing = 0;
    const batchSize = 50;

    for (let i = 0; i < catalog.length; i += batchSize) {
      const batch = catalog.slice(i, i + batchSize);
      await prisma.$transaction(
        batch.map((item) =>
          prisma.resource.updateMany({
            where: { companyId: company.id, sku: item.sku, type: ResourceType.MATERIAL },
            data: {
              name: item.name,
              unit: item.unit,
              rate: item.rate,
              costPrice: item.costPrice,
              mrp: item.mrp,
              brandOrSpec: item.brandOrSpec,
              genericName: item.genericName ?? null,
              hsnSacCode: item.hsn,
              gstRate: item.gstRate,
              category: item.category,
              itemCode: item.sku,
              reorderPoint: item.reorderPoint,
              lastRateUpdatedAt: new Date(),
            },
          }),
        ),
      );
      for (const item of batch) {
        // eslint-disable-next-line no-await-in-loop
        const r = await prisma.resource.count({
          where: { companyId: company.id, sku: item.sku, type: ResourceType.MATERIAL },
        });
        if (r === 0) missing += 1;
        else updated += 1;
      }
      const done = Math.min(i + batchSize, catalog.length);
      // eslint-disable-next-line no-console
      console.log(`  …${done}/${catalog.length} SKUs`);
    }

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
      `Done in ${sec}s — updated ${updated} SKU(s), missing ${missing}, bad generic names left: ${bad}`,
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