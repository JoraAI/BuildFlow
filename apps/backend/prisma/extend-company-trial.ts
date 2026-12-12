/**
 * Extend a company's trial on the current DATABASE_URL (use SaaS profile for production SaaS).
 *
 *   cd apps/backend
 *   pnpm exec tsx prisma/extend-company-trial.ts --name "The creamy kulfi" --days 10
 */
import { PrismaClient, SubscriptionStatus } from '@prisma/client';

const DAY_MS = 86_400_000;

/** Neon from WSL often needs hostaddr; set before PrismaClient connects. */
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

async function main(): Promise<void> {
  const name = arg('name') ?? arg('company');
  const daysRaw = arg('days') ?? '10';
  const days = Number(daysRaw);
  if (!name?.trim()) {
    throw new Error('Pass --name "Company name" (and optional --days 10)');
  }
  if (!Number.isFinite(days) || days <= 0) {
    throw new Error('--days must be a positive number');
  }

  await ensureReachableDatabaseUrl();
  const prisma = new PrismaClient();
  try {
    const company = await prisma.company.findFirst({
      where: { name: { equals: name.trim(), mode: 'insensitive' } },
    });
    if (!company) {
      const fuzzy = await prisma.company.findMany({
        where: { name: { contains: name.trim(), mode: 'insensitive' } },
        select: { id: true, name: true, trialEndsAt: true, subscriptionStatus: true },
        take: 10,
      });
      throw new Error(
        `No exact company match for "${name}". ${
          fuzzy.length ? `Similar: ${fuzzy.map((c) => c.name).join(', ')}` : 'No similar names.'
        }`,
      );
    }

    const now = new Date();
    const currentEnd = company.trialEndsAt;
    const base =
      currentEnd && currentEnd.getTime() > now.getTime() ? currentEnd : now;
    const trialEndsAt = new Date(base.getTime() + days * DAY_MS);

    let subscriptionStatus = company.subscriptionStatus;
    if (
      subscriptionStatus === SubscriptionStatus.EXPIRED ||
      subscriptionStatus === SubscriptionStatus.CANCELLED
    ) {
      subscriptionStatus = SubscriptionStatus.TRIAL;
    }

    const updated = await prisma.company.update({
      where: { id: company.id },
      data: { trialEndsAt, subscriptionStatus },
    });

    // eslint-disable-next-line no-console
    console.log(`Updated ${updated.name}`);
    // eslint-disable-next-line no-console
    console.log(`  trialEndsAt: ${updated.trialEndsAt?.toISOString() ?? 'null'}`);
    // eslint-disable-next-line no-console
    console.log(`  subscriptionStatus: ${updated.subscriptionStatus}`);
    // eslint-disable-next-line no-console
    console.log(`  (+${days} day(s) from ${base.toISOString().slice(0, 10)})`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  // eslint-disable-next-line no-console
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});