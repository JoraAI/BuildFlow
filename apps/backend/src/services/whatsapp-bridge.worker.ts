/**
 * Unofficial WhatsApp linked-device bridge (Baileys) for inbound customer POs.
 * Not Meta Cloud API / Twilio. Sessions can expire; against Meta ToS.
 *
 * After a successful QR scan WhatsApp closes the socket with status 515
 * (restartRequired). That is expected — reconnect immediately with saved creds.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { logger } from '../config/logger';
import { ingestInboundMessage } from './inbound-order.service';
import {
  isWhatsAppManualLogoutDisconnect,
  shouldForceWhatsAppBridgeReconnect,
} from './whatsapp-bridge-state';

type BridgeSock = {
  end: (err?: Error) => void;
  logout?: () => Promise<void>;
  ev: { on: (event: string, cb: (...args: unknown[]) => void) => void };
  user?: { id?: string };
};

const sockets = new Map<string, BridgeSock>();
const socketOpen = new Map<string, boolean>();
const bridgeStartedAt = new Map<string, number>();
const authDirs = new Map<string, string>();
/** Skip auto-reconnect when we intentionally tear down a socket. */
const intentionalClose = new Set<string>();
const reconnectTimer = new Map<string, ReturnType<typeof setTimeout>>();
const bridgeStartInFlight = new Set<string>();
const MAX_RECONNECT_ATTEMPTS = 25;
const INTENTIONAL_CLOSE_GRACE_MS = 15_000;

function hasPersistedAuth(companyId: string, authState: unknown): boolean {
  if (authState && typeof authState === 'object' && Object.keys(authState as object).length > 0) {
    return true;
  }
  return Object.keys(snapshotAuthFiles(companyId)).length > 0;
}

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

function clearReconnectTimer(companyId: string) {
  const t = reconnectTimer.get(companyId);
  if (t) clearTimeout(t);
  reconnectTimer.delete(companyId);
}

/** Clear scheduled reconnect before manual Retry connect / QR request. */
export function clearWhatsAppReconnectTimerExport(companyId: string): void {
  clearReconnectTimer(companyId);
}

function scheduleReconnect(companyId: string, delayMs: number) {
  clearReconnectTimer(companyId);
  reconnectTimer.set(
    companyId,
    setTimeout(() => {
      reconnectTimer.delete(companyId);
      void (async () => {
        const s = await readSettings(companyId);
        if (s.enabled === false) return;
        const attempts = Number(s.reconnectAttempts ?? 0) + 1;
        if (attempts > MAX_RECONNECT_ATTEMPTS) {
          await writeSettings(companyId, {
            status: 'RECONNECTING',
            reconnectAttempts: 0,
            lastError:
              'WhatsApp link is taking longer than usual — use Retry connect or wait; your session is still saved.',
          });
          scheduleReconnect(companyId, 60_000);
          return;
        }
        await writeSettings(companyId, { reconnectAttempts: attempts });
        await ensureWhatsAppBridgeForCompany(companyId, { force: true });
      })();
    }, delayMs),
  );
}

function disconnectStatusCode(err: unknown): number | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const e = err as {
    output?: { statusCode?: number };
    data?: { statusCode?: number };
    statusCode?: number;
  };
  return e.output?.statusCode ?? e.data?.statusCode ?? e.statusCode;
}


type WaMediaSock = {
  updateMediaMessage: (message: unknown) => Promise<unknown>;
  logger?: { info: (o: unknown, msg?: string) => void; warn: (o: unknown, msg?: string) => void };
};

async function extractInboundMedia(
  baileys: typeof import('@whiskeysockets/baileys'),
  sock: WaMediaSock,
  m: Record<string, unknown>,
): Promise<{ filename: string; contentType: string; base64: string } | null> {
  const content = baileys.extractMessageContent(
    (m as { message?: unknown }).message as never,
  );
  if (!content) return null;
  const contentType = baileys.getContentType(content);
  if (!contentType || !['imageMessage', 'documentMessage'].includes(contentType)) {
    return null;
  }
  try {
    const buf = await baileys.downloadMediaMessage(
      m as never,
      'buffer',
      {},
      {
        logger: (sock.logger ?? logger) as never,
        reuploadRequest: (msg) => sock.updateMediaMessage(msg) as Promise<never>,
      },
    );
    const doc = content.documentMessage as { fileName?: string; mimetype?: string } | undefined;
    const img = content.imageMessage as { mimetype?: string } | undefined;
    const { isPoInboundAttachment } = await import('./inbound-po-routing');
    const filename = doc?.fileName || (contentType === 'documentMessage' ? 'whatsapp-document' : 'whatsapp-image');
    const contentTypeHeader = doc?.mimetype || img?.mimetype || 'application/octet-stream';
    const size = buf.length;
    if (!isPoInboundAttachment({ filename, contentType: contentTypeHeader, size })) {
      return null;
    }
    return {
      filename,
      contentType: contentTypeHeader,
      base64: Buffer.from(buf).toString('base64'),
    };
  } catch (err) {
    logger.warn('WhatsApp media download failed', { error: String(err) });
    return null;
  }
}

function conversationFromContent(
  baileys: typeof import('@whiskeysockets/baileys'),
  rawMessage: Record<string, unknown> | null | undefined,
): string {
  const content = baileys.extractMessageContent(rawMessage as never);
  if (!content) return '';
  return (
    (content.conversation as string) ||
    content.extendedTextMessage?.text ||
    content.imageMessage?.caption ||
    content.documentMessage?.caption ||
    content.documentMessage?.fileName ||
    ''
  );
}

async function handleIncomingMessage(
  companyId: string,
  msg: {
    key?: { id?: string | null; remoteJid?: string | null; fromMe?: boolean | null };
    message?: Record<string, unknown> | null;
    pushName?: string | null;
  },
  baileys: typeof import('@whiskeysockets/baileys'),
): Promise<void> {
  if (msg.key?.fromMe) return;
  const remoteJid = msg.key?.remoteJid || '';
  if (!remoteJid || remoteJid.endsWith('@g.us') || remoteJid.endsWith('@broadcast')) return;

  const message = msg.message || {};
  const conversation = conversationFromContent(baileys, message);

  const attachments: Array<{ filename: string; contentType: string; base64: string }> = [];
  const media = message.__bfMedia as
    | { filename: string; contentType: string; base64: string }
    | undefined;
  if (media?.base64) attachments.push(media);

  if (attachments.length === 0) return;

  const { filterPoInboundAttachments } = await import('./inbound-po-routing');
  const poAttachments = filterPoInboundAttachments(attachments);
  if (poAttachments.length === 0) return;
  attachments.length = 0;
  attachments.push(...poAttachments);

  const phone = remoteJid.replace(/@.*/, '');
  const externalId = msg.key?.id || `wa-${Date.now()}`;

  const ingested = await ingestInboundMessage({
    companyId,
    channel: 'WHATSAPP',
    externalId: String(externalId),
    fromPhone: phone.startsWith('+') ? phone : `+${phone}`,
    subject: msg.pushName ? `WhatsApp from ${msg.pushName}` : `WhatsApp ${phone}`,
    rawText: conversation.trim() || 'WhatsApp PO attachment',
    attachments,
  });
  if (!ingested) return;
  logger.info('WhatsApp PO ingested', {
    companyId,
    externalId: ingested.externalId,
    attachmentCount: attachments.length,
  });
}

function markIntentionalClose(companyId: string) {
  intentionalClose.add(companyId);
  setTimeout(() => intentionalClose.delete(companyId), INTENTIONAL_CLOSE_GRACE_MS);
}

async function endSocket(companyId: string, sock: BridgeSock | undefined, logout = false) {
  if (!sock) return;
  markIntentionalClose(companyId);
  clearReconnectTimer(companyId);
  try {
    if (logout && typeof sock.logout === 'function') {
      await sock.logout().catch(() => undefined);
    } else {
      sock.end();
    }
  } catch {
    /* ignore */
  }
  sockets.delete(companyId);
  socketOpen.delete(companyId);
  bridgeStartedAt.delete(companyId);
}

export function hasWhatsAppReconnectScheduled(companyId: string): boolean {
  return reconnectTimer.has(companyId);
}

export function whatsAppBridgeSocketOpen(companyId: string): boolean {
  return sockets.has(companyId) && socketOpen.get(companyId) === true;
}

export async function nudgeWhatsAppBridgeIfStale(companyId: string): Promise<void> {
  const s = await readSettings(companyId);
  const authState = s.authState;
  const hasAuth =
    Boolean(authState) &&
    typeof authState === 'object' &&
    Object.keys(authState as object).length > 0;
  const status = (s.status as string) || 'DISCONNECTED';
  const connectingSinceMs =
    typeof s.connectingSince === 'string' ? Date.parse(s.connectingSince) : null;
  const lastSyncAtMs =
    typeof s.lastSyncAt === 'string' ? Date.parse(s.lastSyncAt) : null;
  const force = shouldForceWhatsAppBridgeReconnect({
    status,
    enabled: s.enabled as boolean | undefined,
    hasAuth,
    hasSocket: sockets.has(companyId),
    socketOpen: whatsAppBridgeSocketOpen(companyId),
    bridgeStartedAtMs: bridgeStartedAt.get(companyId) ?? null,
    connectingSinceMs: Number.isFinite(connectingSinceMs) ? connectingSinceMs! : null,
    lastSyncAtMs: Number.isFinite(lastSyncAtMs) ? lastSyncAtMs! : null,
    nowMs: Date.now(),
    reconnectPending: hasWhatsAppReconnectScheduled(companyId) || bridgeStartInFlight.has(companyId),
  });
  if (!force) return;
  logger.info('WhatsApp bridge stale — reopening socket', {
    companyId,
    status,
    hasSocket: sockets.has(companyId),
    socketOpen: whatsAppBridgeSocketOpen(companyId),
  });
  await ensureWhatsAppBridgeForCompany(companyId, { force: true });
}

export async function ensureWhatsAppBridgeForCompany(
  companyId: string,
  opts?: { force?: boolean },
): Promise<void> {
  const settingsBefore = await readSettings(companyId);
  if (settingsBefore.enabled === false) return;

  if (bridgeStartInFlight.has(companyId) && !opts?.force) return;

  if (sockets.has(companyId)) {
    if (!opts?.force && whatsAppBridgeSocketOpen(companyId)) return;
    if (!opts?.force) {
      const started = bridgeStartedAt.get(companyId) ?? Date.now();
      const connectingSince =
        typeof settingsBefore.connectingSince === 'string'
          ? Date.parse(settingsBefore.connectingSince)
          : null;
      const stale = shouldForceWhatsAppBridgeReconnect({
        status: (settingsBefore.status as string) || 'DISCONNECTED',
        enabled: settingsBefore.enabled as boolean | undefined,
        hasAuth: hasPersistedAuth(companyId, settingsBefore.authState),
        hasSocket: true,
        socketOpen: false,
        bridgeStartedAtMs: started,
        connectingSinceMs: Number.isFinite(connectingSince) ? connectingSince! : null,
        nowMs: Date.now(),
        reconnectPending:
          hasWhatsAppReconnectScheduled(companyId) || bridgeStartInFlight.has(companyId),
      });
      if (!stale) return;
    }
    clearReconnectTimer(companyId);
    await endSocket(companyId, sockets.get(companyId));
  }

  if (bridgeStartInFlight.has(companyId) && !opts?.force) return;
  bridgeStartInFlight.add(companyId);

  try {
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

  const settings = settingsBefore;
  restoreAuthFiles(companyId, settings.authState);

  const { state, saveCreds } = await baileys.useMultiFileAuthState(authDirFor(companyId));
  const credsRegistered = Boolean(state.creds?.registered);
  const paired = credsRegistered || hasPersistedAuth(companyId, settings.authState);
  const latest = await baileys.fetchLatestBaileysVersion().catch(() => null);
  const waVersion: [number, number, number] = latest?.version ?? [2, 3000, 1015901307];

  const makeWASocket = baileys.makeWASocket ?? baileys.default;
  const sock = makeWASocket({
    auth: state,
    version: waVersion,
    printQRInTerminal: false,
    syncFullHistory: false,
    markOnlineOnConnect: false,
  }) as unknown as BridgeSock & WaMediaSock;

  sockets.set(companyId, sock);
  socketOpen.set(companyId, false);
  bridgeStartedAt.set(companyId, Date.now());
  const connectingSince = new Date().toISOString();
  await writeSettings(companyId, {
    status: paired ? 'RECONNECTING' : 'QR',
    ...(paired ? { qr: null } : {}),
    connectingSince,
    lastError: null,
  });

  sock.ev.on('connection.update', (...args: unknown[]) => {
    const update = (args[0] || {}) as {
      connection?: string;
      lastDisconnect?: { error?: unknown };
      qr?: string;
      isNewLogin?: boolean;
    };
    void (async () => {
      const live = await readSettings(companyId);
      if (live.enabled === false) return;

      if (update.qr) {
        const paired =
          credsRegistered ||
          hasPersistedAuth(companyId, live.authState) ||
          Boolean(state.creds?.registered);
        if (paired) {
          await writeSettings(companyId, { status: 'RECONNECTING', qr: null, lastError: null });
        } else {
          await writeSettings(companyId, { status: 'QR', qr: update.qr, lastError: null });
        }
      }
      if (update.isNewLogin) {
        // Pairing succeeded; WhatsApp will close with 515 and we must reopen.
        await saveCreds();
        await writeSettings(companyId, {
          status: 'RECONNECTING',
          qr: null,
          connectingSince: new Date().toISOString(),
          lastError: null,
          authState: snapshotAuthFiles(companyId),
        });
      }
      if (update.connection === 'open') {
        clearReconnectTimer(companyId);
        socketOpen.set(companyId, true);
        const phone = sock.user?.id?.replace(/:.*/, '').replace(/@.*/, '') || null;
        await saveCreds();
        await writeSettings(companyId, {
          status: 'CONNECTED',
          qr: null,
          phone,
          lastSyncAt: new Date().toISOString(),
          lastError: null,
          reconnectAttempts: 0,
          connectingSince: null,
          authState: snapshotAuthFiles(companyId),
        });
        logger.info('WhatsApp bridge connected', { companyId, phone });
      }
      if (update.connection === 'close') {
        // A replaced socket's late `close` must not evict the newer live connection.
        if (sockets.get(companyId) !== sock) {
          return;
        }
        sockets.delete(companyId);
        socketOpen.set(companyId, false);
        if (intentionalClose.has(companyId)) {
          intentionalClose.delete(companyId);
          return;
        }

        try {
          await saveCreds();
        } catch {
          /* ignore */
        }
        const authState = snapshotAuthFiles(companyId);
        const code = disconnectStatusCode(update.lastDisconnect?.error);
        const Dr = baileys.DisconnectReason;
        const restartRequired = code === Dr?.restartRequired; // 515
        const replaced = code === Dr?.connectionReplaced;

        if (isWhatsAppManualLogoutDisconnect(code)) {
          clearReconnectTimer(companyId);
          await writeSettings(companyId, {
            status: 'DISCONNECTED',
            qr: null,
            phone: null,
            lastError: 'Logged out from WhatsApp — scan QR again',
            authState: null,
            enabled: false,
            reconnectAttempts: 0,
            connectingSince: null,
          });
          return;
        }

        const delayMs = restartRequired ? 750 : replaced ? 4_000 : 3_000;
        if (replaced) {
          logger.warn('WhatsApp connection replaced — single reconnect', { companyId, code });
        }

        // 515 after QR pair is normal — phone already shows the device as linked.
        const priorConnecting =
          typeof live.connectingSince === 'string' ? live.connectingSince : null;
        const connectingSince =
          restartRequired && priorConnecting ? priorConnecting : new Date().toISOString();
        await writeSettings(companyId, {
          status: 'RECONNECTING',
          qr: null,
          connectingSince,
          lastError: restartRequired
            ? null
            : replaced
              ? null
              : `Temporary disconnect (${code ?? 'unknown'}) — reconnecting…`,
          authState,
        });
        scheduleReconnect(companyId, delayMs);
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
          const downloaded = await extractInboundMedia(baileys, sock, m);
          if (!downloaded) return;
          message.__bfMedia = downloaded;
          m.message = message;
          await handleIncomingMessage(companyId, m as never, baileys);
        } catch (err) {
          logger.warn('WhatsApp inbound handle failed', { companyId, error: String(err) });
        }
      })();
    }
  });
  } finally {
    bridgeStartInFlight.delete(companyId);
  }
}

export async function disconnectWhatsAppBridgeForCompany(companyId: string): Promise<void> {
  clearReconnectTimer(companyId);
  markIntentionalClose(companyId);
  await endSocket(companyId, sockets.get(companyId), true);
  sockets.delete(companyId);
  socketOpen.delete(companyId);
  bridgeStartedAt.delete(companyId);
  const dir = authDirs.get(companyId) ?? authDirFor(companyId);
  if (dir && fs.existsSync(dir)) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
  await writeSettings(companyId, {
    status: 'DISCONNECTED',
    enabled: false,
    qr: null,
    phone: null,
    authState: null,
    reconnectAttempts: 0,
    lastError: null,
  });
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
      await ensureWhatsAppBridgeForCompany(row.companyId, { force: true });
    } catch (err) {
      logger.warn('WhatsApp bridge start failed', { companyId: row.companyId, error: String(err) });
    }
  }
  logger.info('WhatsApp bridge starter finished', { companies: rows.length });
}
