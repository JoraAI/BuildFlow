/**
 * Re-enable IMAP ingest and set cursor to newest UID (skip mailbox history).
 *   pnpm exec tsx prisma/enable-email-inbox-from-now.ts --name "Sree Vijaya Sales"
 */
import { PrismaClient } from '@prisma/client';
import { markEmailInboxCaughtUp } from '../src/services/email-inbox.worker';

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
  const res = await fetch(
    `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(hostname)}&type=A`,
    { headers: { accept: 'application/dns-json' } },
  );
  const data = (await res.json()) as { Answer?: Array<{ type: number; data: string }> };
  const ip = data.Answer?.find((a) => a.type === 1)?.data;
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
  if (!name?.trim()) throw new Error('Pass --name "Company name"');

  await ensureReachableDatabaseUrl();
  const prisma = new PrismaClient();
  try {
    const company = await prisma.company.findFirst({
      where: { name: { equals: name.trim(), mode: 'insensitive' } },
    });
    if (!company) throw new Error(`Company not found: ${name}`);

    const row = await prisma.companyIntegration.findUnique({
      where: { companyId_provider: { companyId: company.id, provider: 'EMAIL_INBOX' } },
    });
    if (!row) throw new Error('EMAIL_INBOX not configured — save IMAP settings in the app first');

    const prev = (row.settings ?? {}) as Record<string, unknown>;
    await prisma.companyIntegration.update({
      where: { id: row.id },
      data: { settings: { ...prev, enabled: true, lastError: null } },
    });

    const lastUid = await markEmailInboxCaughtUp(company.id);
    // eslint-disable-next-line no-console
    console.log(`Gmail ingest enabled for ${company.name}; lastUid=${lastUid} (only newer mail will ingest)`);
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