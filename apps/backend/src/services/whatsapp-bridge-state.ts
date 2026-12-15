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
  reconnectPending?: boolean;
  /** After this many ms without an open socket, recreate the Baileys socket. */
  staleMs?: number;
}): boolean {
  if (args.enabled === false) return false;
  if (args.reconnectPending) return false;
  const staleMs = args.staleMs ?? 45_000;
  const status = args.status;
  if (!['CONNECTING', 'RECONNECTING', 'CONNECTED'].includes(status)) return false;
  if (args.socketOpen) return false;

  if (status === 'CONNECTED') {
    if (!args.hasSocket) return true;
    if (!args.socketOpen && args.hasSocket) {
      const anchor = args.bridgeStartedAtMs ?? args.nowMs;
      return args.nowMs - anchor >= staleMs;
    }
    return false;
  }

  const since =
    args.connectingSinceMs ?? args.bridgeStartedAtMs ?? args.nowMs;
  const age = args.nowMs - since;

  if (!args.hasSocket) {
    if (args.hasAuth) return age >= staleMs;
    return age >= staleMs && (status === 'CONNECTING' || status === 'RECONNECTING');
  }

  if (!args.socketOpen) {
    const anchor = args.bridgeStartedAtMs ?? since;
    return args.nowMs - anchor >= staleMs;
  }

  return false;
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

/** True when only a manual logout / unlink should wipe creds and disable the bridge. */
export function isWhatsAppManualLogoutDisconnect(code: number | undefined): boolean {
  return code === 401;
}