import {
  normalizeWhatsAppBridgeStatus,
  shouldForceWhatsAppBridgeReconnect,
} from '../../services/whatsapp-bridge-state';

describe('whatsapp-bridge-state', () => {
  const now = Date.parse('2026-01-01T12:00:00.000Z');

  it('forces reconnect when paired creds exist but server has no socket', () => {
    expect(
      shouldForceWhatsAppBridgeReconnect({
        status: 'CONNECTING',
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

  it('forces CONNECTED in DB without open socket (post-restart)', () => {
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
      }),
    ).toBe(true);
  });

  it('normalizes CONNECTING with auth to RECONNECTING for UI', () => {
    expect(
      normalizeWhatsAppBridgeStatus({ status: 'CONNECTING', hasAuth: true }),
    ).toBe('RECONNECTING');
  });
});