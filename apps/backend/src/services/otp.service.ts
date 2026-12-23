/**
 * BuildFlow - OTP helpers for invite accept & login (Redis-backed).
 * Supports SMS (MSG91 Flow / Twilio) and email (Resend / SMTP). Master code bypass for seed/dev.
 */
import { createHash, randomInt, randomBytes } from 'crypto';
import { OTP_DIGITS } from '@buildflow/shared';
import { redis } from '../lib/redis';
import { ApiError } from '../utils/errors';
import { env } from '../config/env';
import { isOtpTestPhone } from '../lib/otp-test-phones';
import { sendOtpSms } from './sms.service';
import { sendTransactionalEmail } from './email.service';
import { logger } from '../config/logger';

const OTP_TTL_SEC = 10 * 60;
const OTP_MAX_ATTEMPTS = 5;

function hashOtp(code: string): string {
  return createHash('sha256').update(code).digest('hex');
}

/** Always 6 digits — shared by Construction ERP, Inventory, and buyer login OTP. */
function generateOtpCode(): string {
  const min = 10 ** (OTP_DIGITS - 1);
  const max = 10 ** OTP_DIGITS - 1;
  return String(randomInt(min, max + 1));
}

/** Strong random password used when joining via OTP (user may set one later). */
export function generateRandomPassword(): string {
  const raw = randomBytes(18).toString('base64url');
  return `Aa1!${raw}`;
}

export function isMasterOtpEnabled(): boolean {
  if (env.OTP_MASTER_ENABLED !== undefined) return env.OTP_MASTER_ENABLED;
  return env.NODE_ENV !== 'production';
}

export function isMasterOtpCode(code: string): boolean {
  return isMasterOtpEnabled() && Boolean(env.OTP_MASTER_CODE) && code === env.OTP_MASTER_CODE;
}

/**
 * Pure gate for master OTP. Integration tests (`nodeEnv=test`) keep a global bypass;
 * everywhere else only OTP_TEST_PHONES (demo accounts) may use the master code.
 */
export function shouldAllowMasterOtp(params: {
  destination: string;
  nodeEnv: string;
  masterEnabled: boolean;
  masterCode?: string | null;
  testPhones?: string | null;
}): boolean {
  if (!params.masterEnabled || !params.masterCode) return false;
  if (params.nodeEnv === 'test') return true;
  return isOtpTestPhone(params.destination, params.testPhones);
}

/** Master OTP (default 111111) — demo phones only outside automated tests. */
export function allowsMasterOtpForDestination(destination: string): boolean {
  return shouldAllowMasterOtp({
    destination,
    nodeEnv: env.NODE_ENV,
    masterEnabled: isMasterOtpEnabled(),
    masterCode: env.OTP_MASTER_CODE,
    testPhones: env.OTP_TEST_PHONES,
  });
}

export type OtpPurpose = 'invite' | 'login' | 'profile_contact';

export async function issueOtp(opts: {
  purpose: OtpPurpose;
  key: string;
  channel: 'sms' | 'email';
  /** Destination stored for verification (normalized phone or lowercase email). */
  destination: string;
  companyId: string;
  messagePrefix: string;
  /** Subject line for email channel. */
  emailSubject?: string;
}): Promise<{ sent: true; expiresInSec: number; destinationMasked: string; devCode?: string }> {
  const code = generateOtpCode();
  const redisKey = `otp:${opts.purpose}:${opts.key}`;
  const skipRedisStore =
    opts.channel === 'sms' && isOtpTestPhone(opts.destination, env.OTP_TEST_PHONES);
  if (!skipRedisStore) {
    try {
      await redis.set(
        redisKey,
        JSON.stringify({
          hash: hashOtp(code),
          attempts: 0,
          channel: opts.channel,
          destination: opts.destination,
          // legacy field kept for older invite consumers
          phone: opts.channel === 'sms' ? opts.destination : undefined,
        }),
        'EX',
        OTP_TTL_SEC,
      );
    } catch (err) {
      logger.error('OTP redis store failed', {
        purpose: opts.purpose,
        destination: opts.destination,
        error: err instanceof Error ? err.message : String(err),
      });
      throw ApiError.badRequest(
        'Sign-in codes are temporarily unavailable. Please try again in a few minutes.',
      );
    }
  }

  const body = `${opts.messagePrefix} ${code}. Valid for 10 minutes.`;
  let delivered = false;
  try {
    if (opts.channel === 'sms') {
      // MSG91 uses DLT Flow (OTP var only); Twilio uses free-text body.
      delivered = await sendOtpSms(opts.companyId, opts.destination, code, body);
    } else {
      delivered = await sendTransactionalEmail({
        to: opts.destination,
        subject: opts.emailSubject ?? 'Your BuildFlow login code',
        text: body,
      });
    }
  } catch (err) {
    logger.warn('OTP delivery failed', {
      purpose: opts.purpose,
      channel: opts.channel,
      destination: opts.destination,
      error: err instanceof Error ? err.message : String(err),
    });
  }

  // When delivery is not configured / failed, expose code outside production.
  // Production must not tell the user the SMS was sent if the provider rejected it.
  if (!delivered) {
    if (env.NODE_ENV !== 'production') {
      logger.info('OTP (dev/test — not delivered)', {
        purpose: opts.purpose,
        channel: opts.channel,
        destination: opts.destination,
        code,
      });
      return {
        sent: true,
        expiresInSec: OTP_TTL_SEC,
        destinationMasked: maskDestination(opts.channel, opts.destination),
        devCode: code,
      };
    }
    throw ApiError.badRequest(
      opts.channel === 'sms'
        ? 'Could not send the OTP SMS. Check the mobile number and try again.'
        : 'Could not send the OTP email. Check the address and try again.',
    );
  }

  return {
    sent: true,
    expiresInSec: OTP_TTL_SEC,
    destinationMasked: maskDestination(opts.channel, opts.destination),
  };
}

export async function consumeOtp(opts: {
  purpose: OtpPurpose;
  key: string;
  code: string;
  expectedDestination?: string;
  /** @deprecated use expectedDestination */
  expectedPhone?: string;
}): Promise<void> {
  const destination = opts.expectedDestination ?? opts.expectedPhone ?? opts.key;
  // Demo / test-phone bypass only — never accept master OTP for arbitrary shops.
  if (isMasterOtpCode(opts.code) && allowsMasterOtpForDestination(destination)) {
    const redisKey = `otp:${opts.purpose}:${opts.key}`;
    try {
      await redis.del(redisKey);
    } catch (err) {
      logger.warn('OTP redis delete skipped during master bypass', {
        purpose: opts.purpose,
        error: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }

  const redisKey = `otp:${opts.purpose}:${opts.key}`;
  let raw: string | null;
  try {
    raw = await redis.get(redisKey);
  } catch (err) {
    logger.error('OTP redis read failed', {
      purpose: opts.purpose,
      error: err instanceof Error ? err.message : String(err),
    });
    throw ApiError.badRequest(
      'Sign-in verification is temporarily unavailable. Please try again in a few minutes.',
    );
  }
  if (!raw) {
    if (isOtpTestPhone(destination, env.OTP_TEST_PHONES)) {
      throw ApiError.badRequest(
        'No OTP session for this demo number. Use demo code 111111 when enabled, or tap Send code first.',
      );
    }
    throw ApiError.badRequest('OTP expired or not requested. Please send a new code.');
  }

  let payload: {
    hash: string;
    attempts: number;
    phone?: string;
    destination?: string;
    channel?: string;
  };
  try {
    payload = JSON.parse(raw) as {
      hash: string;
      attempts: number;
      phone?: string;
      destination?: string;
      channel?: string;
    };
  } catch {
    await redis.del(redisKey);
    throw ApiError.badRequest('Invalid OTP session. Please send a new code.');
  }

  const expected = opts.expectedDestination ?? opts.expectedPhone;
  const stored = payload.destination ?? payload.phone;
  if (expected && stored && stored !== expected) {
    throw ApiError.badRequest(
      payload.channel === 'email'
        ? 'OTP does not match this email'
        : 'OTP does not match this mobile number',
    );
  }

  if (payload.attempts >= OTP_MAX_ATTEMPTS) {
    await redis.del(redisKey);
    throw ApiError.badRequest('Too many invalid OTP attempts. Please send a new code.');
  }

  if (hashOtp(opts.code) !== payload.hash) {
    payload.attempts += 1;
    const ttl = await redis.ttl(redisKey);
    await redis.set(redisKey, JSON.stringify(payload), 'EX', ttl > 0 ? ttl : OTP_TTL_SEC);
    throw ApiError.badRequest('Invalid OTP');
  }

  await redis.del(redisKey);
}

function maskDestination(channel: 'sms' | 'email', destination: string): string {
  if (channel === 'email') {
    const [local, domain] = destination.split('@');
    if (!domain || !local) return '***';
    const visible = local.slice(0, Math.min(2, local.length));
    return `${visible}***@${domain}`;
  }
  const digits = destination.replace(/\D/g, '');
  return digits.length >= 4 ? `******${digits.slice(-4)}` : '******';
}
