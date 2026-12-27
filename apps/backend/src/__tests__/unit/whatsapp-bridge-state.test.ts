import {
  isWhatsAppManualLogoutDisconnect,
  normalizeWhatsAppBridgeStatus,
  shouldForceWhatsAppBridgeReconnect,
} from '../../services/whatsapp-bridge-state';

describe('whatsapp-bridge-state', () => {
  const now = Date.parse('2026-01-01T12:00:00.000Z');

  it('forces reconnect only after stale window when pairing creds exist mid-reconnect', () => {
    expect(
      shouldForceWhatsAppBridgeReconnect({
        status: 'RECONNECTING',
        enabled: true,
        hasAuth: true,
        hasSocket: false,
        socketOpen: false,
        bridgeStartedAtMs: null,
        connectingSinceMs: now - 5_000,
        nowMs: now,
      }),
    ).toBe(false);
    expect(
      shouldForceWhatsAppBridgeReconnect({
        status: 'RECONNECTING',
        enabled: true,
        hasAuth: true,
        hasSocket: false,
        socketOpen: false,
        bridgeStartedAtMs: null,
        connectingSinceMs: now - 120_000,
        nowMs: now,
      }),
    ).toBe(true);
  });

  it('does not force while a scheduled reconnect is pending', () => {
    expect(
      shouldForceWhatsAppBridgeReconnect({
        status: 'CONNECTED',
        enabled: true,
        hasAuth: true,
        hasSocket: false,
        socketOpen: false,
        bridgeStartedAtMs: null,
        connectingSinceMs: null,
        nowMs: now,
        reconnectPending: true,
      }),
    ).toBe(false);
  });

  it('forces RECONNECTING past stale window even when reconnect timer is pending', () => {
    expect(
      shouldForceWhatsAppBridgeReconnect({
        status: 'RECONNECTING',
        enabled: true,
        hasAuth: true,
        hasSocket: false,
        socketOpen: false,
        bridgeStartedAtMs: null,
        connectingSinceMs: now - 60_000,
        nowMs: now,
        reconnectPending: true,
      }),
    ).toBe(true);
  });

  it('does not force when socket is open', () => {
    expect(
      shouldForceWhatsAppBridgeReconnect({
        status: 'CONNECTED',
        enabled: true,
        hasAuth: true,
        hasSocket: true,
        socketOpen: true,
        bridgeStartedAtMs: now - 5_000,
        connectingSinceMs: null,
        nowMs: now,
      }),
    ).toBe(false);
  });

  it('forces CONNECTED in DB without socket (post-restart)', () => {
    expect(
      shouldForceWhatsAppBridgeReconnect({
        status: 'CONNECTED',
        enabled: true,
        hasAuth: true,
        hasSocket: false,
        socketOpen: false,
        bridgeStartedAtMs: null,
        connectingSinceMs: null,
        lastSyncAtMs: now - 120_000,
        nowMs: now,
      }),
    ).toBe(true);
  });

  it('does not force CONNECTED without socket during post-open grace', () => {
    expect(
      shouldForceWhatsAppBridgeReconnect({
        status: 'CONNECTED',
        enabled: true,
        hasAuth: true,
        hasSocket: false,
        socketOpen: false,
        bridgeStartedAtMs: null,
        connectingSinceMs: null,
        lastSyncAtMs: now - 5_000,
        nowMs: now,
      }),
    ).toBe(false);
  });

  it('normalizes CONNECTING with auth to RECONNECTING for UI', () => {
    expect(
      normalizeWhatsAppBridgeStatus({ status: 'CONNECTING', hasAuth: true }),
    ).toBe('RECONNECTING');
  });

  it('treats only 401 as manual logout', () => {
    expect(isWhatsAppManualLogoutDisconnect(401)).toBe(true);
    expect(isWhatsAppManualLogoutDisconnect(440)).toBe(false);
    expect(isWhatsAppManualLogoutDisconnect(403)).toBe(false);
  });
});