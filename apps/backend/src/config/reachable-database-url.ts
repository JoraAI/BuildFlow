/**
 * WSL / broken DNS: resolve Neon host via Cloudflare DoH and connect by IP + endpoint option.
 * No-op for localhost or numeric hosts. Mutates process.env.DATABASE_URL before Prisma starts.
 */
export async function applyReachableDatabaseUrl(): Promise<void> {
  const raw = process.env.DATABASE_URL;
  if (!raw) return;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return;
  }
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
    if (!ip) {
      const cname = data.Answer?.find((a) => a.type === 5)?.data?.replace(/\.$/, '');
      if (cname) {
        const res2 = await fetch(
          `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(cname)}&type=A`,
          { headers: { accept: 'application/dns-json' } },
        );
        const data2 = (await res2.json()) as { Answer?: Array<{ type: number; data: string }> };
        ip = data2.Answer?.find((a) => a.type === 1)?.data;
      }
    }
  } catch {
    ip = undefined;
  }
  if (!ip) return;

  u.hostname = ip;
  const endpointHost = hostname.replace(/-pooler(?=\.)/, '');
  const endpointId = endpointHost.split('.')[0];
  if (!u.searchParams.get('options')) {
    u.searchParams.set('options', `endpoint=${endpointId}`);
  }
  if (!u.searchParams.get('sslmode')) u.searchParams.set('sslmode', 'require');
  process.env.DATABASE_URL = u.toString();
}