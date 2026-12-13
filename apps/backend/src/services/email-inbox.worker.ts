/**
 * IMAP poller for inbound customer POs.
 * Polls CompanyIntegration EMAIL_INBOX rows and enqueues ingestInboundMessage.
 */
import { simpleParser } from 'mailparser';
import type { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { logger } from '../config/logger';
import { ingestInboundMessage } from './inbound-order.service';
import { isImageAttachment, looksLikeExcel } from './inbound-po-routing';

export type EmailInboxConfig = {
  companyId: string;
  host: string;
  port: number;
  secure: boolean;
  user: string;
  password: string;
  folder: string;
  enabled: boolean;
  lastUid: number;
};

export async function fetchEmailInboxConfig(companyId: string): Promise<EmailInboxConfig | null> {
  const row = await prisma.companyIntegration.findUnique({
    where: { companyId_provider: { companyId, provider: 'EMAIL_INBOX' } },
  });
  if (!row) return null;
  const s = row.settings as Record<string, unknown>;
  if (!s.host || !s.user || !s.password) return null;
  return {
    companyId,
    host: String(s.host),
    port: Number(s.port) || 993,
    secure: s.secure !== false,
    user: String(s.user),
    password: String(s.password),
    folder: String(s.folder || 'INBOX'),
    enabled: s.enabled !== false,
    lastUid: Number(s.lastUid) || 0,
  };
}

async function saveInboxMeta(
  companyId: string,
  patch: Record<string, unknown>,
): Promise<void> {
  const row = await prisma.companyIntegration.findUnique({
    where: { companyId_provider: { companyId, provider: 'EMAIL_INBOX' } },
  });
  if (!row) return;
  const prev = (row.settings ?? {}) as Record<string, unknown>;
  await prisma.companyIntegration.update({
    where: { id: row.id },
    data: { settings: { ...prev, ...patch } as Prisma.InputJsonValue },
  });
}

const MIN_INLINE_IMAGE_BYTES = 12_000;

type ParsedMailAttachment = {
  filename?: string;
  contentType?: string;
  content?: Buffer;
  size?: number;
  contentDisposition?: string;
};

/** v1: ingest email only when it carries PO-like files — not subject/body keyword matches alone. */
export function isIngestibleEmailAttachment(att: ParsedMailAttachment): boolean {
  const filename = att.filename || 'attachment';
  const contentType = att.contentType || 'application/octet-stream';
  const meta = { filename, contentType };
  const size = att.size ?? att.content?.length ?? 0;
  if (!size) return false;

  if (looksLikeExcel(meta) || contentType.includes('pdf') || filename.toLowerCase().endsWith('.pdf')) {
    return true;
  }
  if (isImageAttachment(meta)) {
    const disp = (att.contentDisposition || '').toLowerCase();
    if (disp === 'inline' && size < MIN_INLINE_IMAGE_BYTES) return false;
    return true;
  }
  const disp = (att.contentDisposition || '').toLowerCase();
  return disp === 'attachment';
}

export function pickIngestibleEmailAttachments(
  attachments: ParsedMailAttachment[],
): Array<{ filename: string; contentType: string; base64: string }> {
  const out: Array<{ filename: string; contentType: string; base64: string }> = [];
  for (const att of attachments) {
    if (!att.content || att.content.length > 8_000_000) continue;
    if (!isIngestibleEmailAttachment(att)) continue;
    out.push({
      filename: att.filename || 'attachment',
      contentType: att.contentType || 'application/octet-stream',
      base64: Buffer.from(att.content).toString('base64'),
    });
  }
  return out;
}

export async function pollCompanyEmailInbox(companyId: string): Promise<number> {
  const cfg = await fetchEmailInboxConfig(companyId);
  if (!cfg || !cfg.enabled) return 0;

  let ImapFlow: typeof import('imapflow').ImapFlow;
  try {
    ({ ImapFlow } = await import('imapflow'));
  } catch (err) {
    logger.warn('imapflow not available', { error: String(err) });
    return 0;
  }

  const client = new ImapFlow({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    auth: { user: cfg.user, pass: cfg.password },
    logger: false,
  });

  let ingested = 0;
  try {
    await client.connect();
    const lock = await client.getMailboxLock(cfg.folder);
    try {
      const sinceUid = cfg.lastUid > 0 ? cfg.lastUid + 1 : 1;
      const uids = await client.search({ uid: `${sinceUid}:*` }, { uid: true });
      const list = Array.isArray(uids) ? uids : [];
      let maxUid = cfg.lastUid;

      for (const uid of list) {
        const nUid = Number(uid);
        if (!Number.isFinite(nUid) || nUid <= cfg.lastUid) continue;
        maxUid = Math.max(maxUid, nUid);

        const downloaded = await client.download(String(uid), undefined, { uid: true });
        if (!downloaded?.content) continue;

        const parsed = await simpleParser(downloaded.content);
        const subject = parsed.subject || '(no subject)';
        const text = [parsed.text, parsed.html ? String(parsed.html).replace(/<[^>]+>/g, ' ') : '']
          .filter(Boolean)
          .join('\n')
          .trim();

        const attachments = pickIngestibleEmailAttachments(parsed.attachments ?? []);
        if (attachments.length === 0) continue;

        await ingestInboundMessage({
          companyId,
          channel: 'EMAIL',
          externalId: `imap-uid-${nUid}`,
          fromAddress: parsed.from?.value?.[0]?.address || parsed.from?.text || null,
          subject,
          receivedAt: parsed.date || new Date(),
          rawText: text.slice(0, 50_000) || null,
          attachments,
        });
        ingested += 1;
      }

      await saveInboxMeta(companyId, {
        lastUid: maxUid,
        lastSyncAt: new Date().toISOString(),
        lastError: null,
      });
    } finally {
      lock.release();
    }
    await client.logout();
  } catch (err) {
    logger.warn('Email inbox poll failed', { companyId, error: String(err) });
    await saveInboxMeta(companyId, { lastError: String(err), lastSyncAt: new Date().toISOString() });
  }
  return ingested;
}

/** Set lastUid to the newest message in the folder so older mail is never ingested. */
export async function markEmailInboxCaughtUp(companyId: string): Promise<number> {
  const cfg = await fetchEmailInboxConfig(companyId);
  if (!cfg) throw new Error('IMAP settings incomplete');

  const { ImapFlow } = await import('imapflow');
  const client = new ImapFlow({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    auth: { user: cfg.user, pass: cfg.password },
    logger: false,
  });

  try {
    await client.connect();
    const lock = await client.getMailboxLock(cfg.folder);
    try {
      const box = client.mailbox;
      const uidNext =
        box && typeof box === 'object' && 'uidNext' in box && typeof box.uidNext === 'number'
          ? box.uidNext
          : 1;
      const lastUid = Math.max(0, uidNext - 1);
      await saveInboxMeta(companyId, {
        lastUid,
        lastSyncAt: new Date().toISOString(),
        lastError: null,
      });
      return lastUid;
    } finally {
      lock.release();
    }
  } finally {
    try {
      await client.logout();
    } catch {
      // ignore
    }
  }
}

export async function pollAllEmailInboxes(): Promise<void> {
  const rows = await prisma.companyIntegration.findMany({
    where: { provider: 'EMAIL_INBOX' },
    select: { companyId: true, settings: true },
  });
  for (const row of rows) {
    const s = row.settings as Record<string, unknown>;
    if (s.enabled === false) continue;
    try {
      const n = await pollCompanyEmailInbox(row.companyId);
      if (n > 0) logger.info('Email inbox ingested messages', { companyId: row.companyId, count: n });
    } catch (err) {
      logger.warn('Email inbox company poll error', { companyId: row.companyId, error: String(err) });
    }
  }
}

let emailTimer: ReturnType<typeof setInterval> | null = null;

export function startEmailInboxCron(): void {
  if (emailTimer) return;
  const tick = () => {
    void pollAllEmailInboxes();
  };
  tick();
  emailTimer = setInterval(tick, 60_000);
  logger.info('Email inbox poller started (60s)');
}
