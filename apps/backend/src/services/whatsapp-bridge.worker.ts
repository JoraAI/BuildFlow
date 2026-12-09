/**
 * Unofficial WhatsApp linked-device bridge (Baileys) for inbound customer POs.
 * Not Meta Cloud API / Twilio. Sessions can expire; against Meta ToS.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { logger } from '../config/logger';
import { ingestInboundMessage } from './inbound-order.service';

type BridgeSock = {
  end: (err?: Error) => void;
  ev: { on: (event: string, cb: (...args: unknown[]) => void) => void };
  user?: { id?: string };
};

const sockets = new Map<string, BridgeSock>();
const authDirs = new Map<string, string>();

function authDirFor(companyId: string): string {
  const dir = path.join(os.tmpdir(), `buildflow-wa-${companyId}`);
  fs.mkdirSync(dir, { recursive: true });
  authDirs.set(companyId, dir);
  return dir;
}

async function readSettings(companyId: string): Promise<Record<string, unknown>> {
  const row = await prisma.companyIntegration.findUnique({
    where: { companyId_provider: { companyId, provider: 'WHATSAPP_BRIDGE' } },
  });
  return ((row?.settings ?? {}) as Record<string, unknown>) || {};
}

async function writeSettings(companyId: string, patch: Record<string, unknown>): Promise<void> {
  const row = await prisma.companyIntegration.findUnique({
    where: { companyId_provider: { companyId, provider: 'WHATSAPP_BRIDGE' } },
  });
  const prev = (row?.settings ?? {}) as Record<string, unknown>;
  const settings = { ...prev, ...patch };
  const settingsJson = settings as Prisma.InputJsonValue;
  if (!row) {
    await prisma.companyIntegration.create({
      data: { companyId, provider: 'WHATSAPP_BRIDGE', settings: settingsJson },
    });
    return;
  }
  await prisma.companyIntegration.update({ where: { id: row.id }, data: { settings: settingsJson } });
}

function restoreAuthFiles(companyId: string, authState: unknown): void {
  const dir = authDirFor(companyId);
  if (!authState || typeof authState !== 'object') return;
  const files = authState as Record<string, string>;
  for (const [name, content] of Object.entries(files)) {
    if (typeof content !== 'string') continue;
    fs.writeFileSync(path.join(dir, name), content, 'utf8');
  }
}

function snapshotAuthFiles(companyId: string): Record<string, string> {
  const dir = authDirFor(companyId);
  const out: Record<string, string> = {};
  if (!fs.existsSync(dir)) return out;
  for (const name of fs.readdirSync(dir)) {
    try {
      out[name] = fs.readFileSync(path.join(dir, name), 'utf8');
    } catch {
      /* ignore */
    }
  }
  return out;
}

function looksLikeOrder(text: string): boolean {
  return /(purchase\s*order|\bpo\b|\border\b|qty|quantity|please\s+supply|pcs|kg|nos)/i.test(text);
}

async function handleIncomingMessage(companyId: string, msg: {
  key?: { id?: string | null; remoteJid?: string | null; fromMe?: boolean | null };
  message?: Record<string, unknown> | null;
  pushName?: string | null;
}): Promise<void> {
  if (msg.key?.fromMe) return;
  const remoteJid = msg.key?.remoteJid || '';
  if (!remoteJid || remoteJid.endsWith('@g.us')) return; // v1: DMs only

  const message = msg.message || {};
  const conversation =
    (message.conversation as string) ||
    ((message.extendedTextMessage as { text?: string } | undefined)?.text) ||
    ((message.imageMessage as { caption?: string } | undefined)?.caption) ||
    ((message.documentMessage as { caption?: string } | undefined)?.caption) ||
    '';

  const attachments: Array<{ filename: string; contentType: string; base64: string }> = [];
  // Media download requires live socket helpers; text/caption path is always handled.
  // When image/document buffers are attached by the socket layer, they arrive as base64 in message.__bfMedia.
  const media = message.__bfMedia as
    | { filename: string; contentType: string; base64: string }
    | undefined;
  if (media?.base64) attachments.push(media);

  if (!conversation.trim() && attachments.length === 0) return;
  if (!looksLikeOrder(conversation) && attachments.length === 0) return;

  const phone = remoteJid.replace(/@.*/, '');
  const externalId = msg.key?.id || `wa-${Date.now()}`;

  await ingestInboundMessage({
    companyId,
    channel: 'WHATSAPP',
    externalId: String(externalId),
    fromPhone: phone.startsWith('+') ? phone : `+${phone}`,
    subject: msg.pushName ? `WhatsApp from ${msg.pushName}` : `WhatsApp ${phone}`,
    rawText: conversation || null,
    attachments,
  });
}

export async function ensureWhatsAppBridgeForCompany(companyId: string): Promise<void> {
  if (sockets.has(companyId)) return;

  let baileys: typeof import('@whiskeysockets/baileys');
  try {
    baileys = await import('@whiskeysockets/baileys');
  } catch (err) {
    logger.warn('Baileys not installed — WhatsApp bridge unavailable', { error: String(err) });
    await writeSettings(companyId, {
      status: 'ERROR',
      lastError: 'WhatsApp bridge package (@whiskeysockets/baileys) is not installed on this server.',
    });
    return;
  }

  const settings = await readSettings(companyId);
  restoreAuthFiles(companyId, settings.authState);

  const { state, saveCreds } = await baileys.useMultiFileAuthState(authDirFor(companyId));
  const latest = await baileys.fetchLatestBaileysVersion().catch(() => null);
  const waVersion: [number, number, number] = latest?.version ?? [2, 3000, 1015901307];

  const makeWASocket = baileys.makeWASocket ?? baileys.default;
  const sock = makeWASocket({
    auth: state,
    version: waVersion,
    printQRInTerminal: false,
    syncFullHistory: false,
  }) as unknown as BridgeSock & {
    downloadMediaMessage?: (msg: unknown) => Promise<Buffer>;
  };

  sockets.set(companyId, sock);

  sock.ev.on('connection.update', (...args: unknown[]) => {
    const update = (args[0] || {}) as {
      connection?: string;
      lastDisconnect?: { error?: { output?: { statusCode?: number } } };
      qr?: string;
    };
    void (async () => {
      if (update.qr) {
        await writeSettings(companyId, { status: 'QR', qr: update.qr, lastError: null });
      }
      if (update.connection === 'open') {
        const phone = sock.user?.id?.replace(/:.*/, '').replace(/@.*/, '') || null;
        await writeSettings(companyId, {
          status: 'CONNECTED',
          qr: null,
          phone,
          lastSyncAt: new Date().toISOString(),
          lastError: null,
          authState: snapshotAuthFiles(companyId),
        });
        logger.info('WhatsApp bridge connected', { companyId, phone });
      }
      if (update.connection === 'close') {
        sockets.delete(companyId);
        const code = update.lastDisconnect?.error?.output?.statusCode;
        const loggedOut = code === baileys.DisconnectReason.loggedOut;
        await writeSettings(companyId, {
          status: loggedOut ? 'DISCONNECTED' : 'RECONNECTING',
          qr: null,
          lastError: loggedOut ? 'Logged out from WhatsApp' : `Disconnected (${code ?? 'unknown'})`,
          authState: snapshotAuthFiles(companyId),
        });
        if (!loggedOut) {
          setTimeout(() => {
            void ensureWhatsAppBridgeForCompany(companyId);
          }, 5_000);
        }
      }
    })();
  });

  sock.ev.on('creds.update', () => {
    void (async () => {
      await saveCreds();
      await writeSettings(companyId, { authState: snapshotAuthFiles(companyId) });
    })();
  });

  sock.ev.on('messages.upsert', (...args: unknown[]) => {
    const payload = (args[0] || {}) as { messages?: Array<Record<string, unknown>>; type?: string };
    if (payload.type !== 'notify' && payload.type !== 'append') return;
    for (const m of payload.messages || []) {
      void (async () => {
        try {
          const message = (m.message || {}) as Record<string, unknown>;
          const hasMedia = Boolean(message.imageMessage || message.documentMessage);
          if (hasMedia && typeof sock.downloadMediaMessage === 'function') {
            try {
              const buf = await sock.downloadMediaMessage(m);
              const doc = message.documentMessage as { fileName?: string; mimetype?: string } | undefined;
              const img = message.imageMessage as { mimetype?: string } | undefined;
              message.__bfMedia = {
                filename: doc?.fileName || 'whatsapp-media',
                contentType: doc?.mimetype || img?.mimetype || 'application/octet-stream',
                base64: Buffer.from(buf).toString('base64'),
              };
              m.message = message;
            } catch (err) {
              logger.warn('WhatsApp media download failed', { companyId, error: String(err) });
            }
          }
          await handleIncomingMessage(companyId, m as never);
        } catch (err) {
          logger.warn('WhatsApp inbound handle failed', { companyId, error: String(err) });
        }
      })();
    }
  });
}

export async function disconnectWhatsAppBridgeForCompany(companyId: string): Promise<void> {
  const sock = sockets.get(companyId);
  if (sock) {
    try {
      sock.end();
    } catch {
      /* ignore */
    }
    sockets.delete(companyId);
  }
  const dir = authDirs.get(companyId);
  if (dir && fs.existsSync(dir)) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
}

export async function startWhatsAppBridges(): Promise<void> {
  const rows = await prisma.companyIntegration.findMany({
    where: { provider: 'WHATSAPP_BRIDGE' },
    select: { companyId: true, settings: true },
  });
  for (const row of rows) {
    const s = row.settings as Record<string, unknown>;
    if (s.enabled === false) continue;
    if (s.status === 'DISCONNECTED' && !s.authState) continue;
    try {
      await ensureWhatsAppBridgeForCompany(row.companyId);
    } catch (err) {
      logger.warn('WhatsApp bridge start failed', { companyId: row.companyId, error: String(err) });
    }
  }
  logger.info('WhatsApp bridge starter finished', { companies: rows.length });
}
