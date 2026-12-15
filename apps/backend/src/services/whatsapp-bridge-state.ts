/**
 * Pure helpers for WhatsApp bridge connectivity (unit-tested).
 */

export function shouldForceWhatsAppBridgeReconnect(args: {
  status: string;
  enabled: boolean | undefined;
  hasAuth: boolean;
  hasSocket: boolean;
  socketOpen: boolean;
  bridgeStartedAtMs: number | null;
  connectingSinceMs: number | null;
  nowMs: number;
  /** After this many ms without an open socket, recreate the Baileys socket. */
  staleMs?: number;
}): boolean {
  if (args.enabled === false) return false;
  const staleMs = args.staleMs ?? 30_000;
  const status = args.status;
  if (!['CONNECTING', 'RECONNECTING', 'CONNECTED'].includes(status)) return false;
  if (args.socketOpen) return false;

  if (!args.hasSocket) {
    if (args.hasAuth) return true;
    return status === 'CONNECTING' || status === 'RECONNECTING';
  }

  if (status === 'CONNECTED') return true;

  const anchor =
    args.bridgeStartedAtMs ?? args.connectingSinceMs ?? args.nowMs;
  return args.nowMs - anchor >= staleMs;
}

export function normalizeWhatsAppBridgeStatus(args: {
  status: string;
  hasAuth: boolean;
}): string {
  if (
    args.hasAuth &&
    (args.status === 'QR' || args.status === 'CONNECTING')
  ) {
    return 'RECONNECTING';
  }
  return args.status;
}