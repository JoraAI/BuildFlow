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
  /** When DB status is CONNECTED but the in-memory socket map is empty (e.g. right after open). */
  lastSyncAtMs?: number | null;
  /** After this many ms without an open socket, recreate the Baileys socket. */
  staleMs?: number;
  /** Do not reopen immediately after a successful `connection.open`. */
  connectedGraceMs?: number;
}): boolean {
  if (args.enabled === false) return false;
  const staleMs = args.staleMs ?? 45_000;
  const status = args.status;
  if (!['CONNECTING', 'RECONNECTING', 'CONNECTED'].includes(status)) return false;
  if (args.socketOpen) return false;

  const since =
    args.connectingSinceMs ?? args.bridgeStartedAtMs ?? args.nowMs;
  const connectingAge = args.nowMs - since;

  if (args.reconnectPending) {
    // Scheduled 515 reconnects must not fight a second socket, unless we've been stuck too long.
    if (status === 'RECONNECTING' && connectingAge >= staleMs) return true;
    return false;
  }

  if (status === 'CONNECTED') {
    const connectedGraceMs = args.connectedGraceMs ?? 45_000;
    if (!args.hasSocket) {
      if (
        args.lastSyncAtMs != null &&
        args.nowMs - args.lastSyncAtMs < connectedGraceMs
      ) {
        return false;
      }
      return true;
    }
    if (!args.socketOpen && args.hasSocket) {
      const anchor = args.bridgeStartedAtMs ?? args.nowMs;
      return args.nowMs - anchor >= staleMs;
    }
    return false;
  }

  if (!args.hasSocket) {
    if (args.hasAuth) return connectingAge >= staleMs;
    return connectingAge >= staleMs && (status === 'CONNECTING' || status === 'RECONNECTING');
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