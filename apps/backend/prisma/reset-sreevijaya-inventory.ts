/**
 * Wipe Sree Vijaya Sales transactions + item master, then re-seed catalog from JSON.
 *
 *   cd apps/backend
 *   pnpm db:reset-sreevijaya-inventory --name "Sree Vijaya Sales" --yes
 *
 * Steps: full fulfillment purge → stock movements/balances → material resources → seed.
 */
import { PrismaClient, ResourceType } from '@prisma/client';
import { execSync } from 'child_process';
import { join } from 'path';

async function ensureReachableDatabaseUrl(): Promise<void> {
  const raw = process.env.DATABASE_URL;
  if (!raw) throw new Error('DATABASE_URL is required');
  const u = new URL(raw);
  const hostname = u.hostname;
  if (
    !hostname ||
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    /^\d+\.\d+\.\d+\.\d+$/.test(hostname)
  ) {
    return;
  }
  let ip: string | undefined;
  try {
    const res = await fetch(
      `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(hostname)}&type=A`,
      { headers: { accept: 'application/dns-json' } },
    );
    const data = (await res.json()) as { Answer?: Array<{ type: number; data: string }> };
    ip = data.Answer?.find((a) => a.type === 1)?.data;
  } catch {
    ip = undefined;
  }
  if (!ip) throw new Error(`Could not resolve ${hostname} via Cloudflare DNS`);
  u.hostname = ip;
  if (!u.searchParams.get('options')) {
    u.searchParams.set('options', `endpoint=${hostname.split('.')[0]}`);
  }
  if (!u.searchParams.get('sslmode')) u.searchParams.set('sslmode', 'require');
  process.env.DATABASE_URL = u.toString();
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  if (i < 0) return undefined;
  return process.argv[i + 1];
}

async function wipeMasterAndStock(prisma: PrismaClient, companyId: string): Promise<void> {
  const locIds = (
    await prisma.stockLocation.findMany({ where: { companyId }, select: { id: true } })
  ).map((l) => l.id);

  if (locIds.length > 0) {
    const mov = await prisma.stockMovement.deleteMany({ where: { locationId: { in: locIds } } });
    const bal = await prisma.stockBalance.deleteMany({ where: { locationId: { in: locIds } } });
    // eslint-disable-next-line no-console
    console.log(`  stock movements removed: ${mov.count}`);
    // eslint-disable-next-line no-console
    console.log(`  stock balances removed: ${bal.count}`);
  }

  const resources = await prisma.resource.deleteMany({
    where: { companyId, type: ResourceType.MATERIAL },
  });
  // eslint-disable-next-line no-console
  console.log(`  material SKUs removed: ${resources.count}`);
}

async function main(): Promise<void> {
  const name = arg('name') ?? 'Sree Vijaya Sales';
  if (!process.argv.includes('--yes')) {
    throw new Error('Destructive reset. Re-run with --yes to confirm.');
  }

  await ensureReachableDatabaseUrl();
  const prisma = new PrismaClient();
  const backendRoot = process.cwd();

  try {
    const company = await prisma.company.findFirst({
      where: { name: { equals: name.trim(), mode: 'insensitive' } },
    });
    if (!company) throw new Error(`Company not found: ${name}`);

    // eslint-disable-next-line no-console
    console.log(`Purging orders for ${company.name}…`);
    execSync(`pnpm exec tsx prisma/clean-enterprise-fulfillment.ts --name ${JSON.stringify(company.name)} --yes`, {
      cwd: backendRoot,
      stdio: 'inherit',
      env: process.env,
    });

    // eslint-disable-next-line no-console
    console.log('Wiping stock and item master…');
    await wipeMasterAndStock(prisma, company.id);

    // eslint-disable-next-line no-console
    console.log('Re-seeding catalog from prisma/data/sree-vijaya-catalog.json…');
    execSync('pnpm exec tsx prisma/seed-sreevijaya.ts', {
      cwd: backendRoot,
      stdio: 'inherit',
      env: process.env,
    });

    const count = await prisma.resource.count({
      where: { companyId: company.id, type: ResourceType.MATERIAL },
    });
    // eslint-disable-next-line no-console
    console.log(`Done. ${count} material SKU(s) on ${company.name}.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  // eslint-disable-next-line no-console
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});