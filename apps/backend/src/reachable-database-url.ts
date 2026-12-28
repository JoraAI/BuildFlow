/**
 * Neon pooler hostnames often fail DNS from WSL. Resolve via Cloudflare DoH and
 * point Prisma at the IPv4 with Neon endpoint SNI (must run before PrismaClient).
 */
import { execSync } from 'node:child_process';

function applyReachableDatabaseUrl(hostname: string, ip: string): void {
  const raw = process.env.DATABASE_URL;
  if (!raw) return;
  const u = new URL(raw);
  u.hostname = ip;
  if (!u.searchParams.get('options')) {
    u.searchParams.set('options', `endpoint=${hostname.split('.')[0]}`);
  }
  if (!u.searchParams.get('sslmode')) {
    u.searchParams.set('sslmode', 'require');
  }
  process.env.DATABASE_URL = u.toString();
}

/** Sync patch for env load (before PrismaClient is constructed). */
export function patchReachableDatabaseUrlSync(): void {
  if (process.env.NODE_ENV === 'test' || process.env.JEST_WORKER_ID !== undefined) {
    return;
  }

  const raw = process.env.DATABASE_URL;
  if (!raw) return;

  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return;
  }

  const hostname = u.hostname;
  if (!hostname || hostname === 'localhost' || /^\d+\.\d+\.\d+\.\d+$/.test(hostname)) {
    return;
  }

  try {
    const out = execSync(
      `curl -sf -H 'accept: application/dns-json' 'https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(hostname)}&type=A'`,
      { encoding: 'utf8', timeout: 10_000 },
    );
    const data = JSON.parse(out) as { Answer?: Array<{ type: number; data: string }> };
    const ip = data.Answer?.find((a) => a.type === 1)?.data;
    if (ip) applyReachableDatabaseUrl(hostname, ip);
  } catch {
    // Leave URL unchanged; Prisma will surface connection errors.
  }
}

export async function ensureReachableDatabaseUrl(): Promise<void> {
  if (process.env.NODE_ENV === 'test' || process.env.JEST_WORKER_ID !== undefined) {
    return;
  }

  const raw = process.env.DATABASE_URL;
  if (!raw) return;

  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return;
  }

  const hostname = u.hostname;
  if (!hostname || hostname === 'localhost' || /^\d+\.\d+\.\d+\.\d+$/.test(hostname)) {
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

  if (!ip) return;

  applyReachableDatabaseUrl(hostname, ip);
}