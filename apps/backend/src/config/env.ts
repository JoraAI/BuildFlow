/**
 * BuildFlow - Environment configuration (Zod-validated)
 */
import dotenv from 'dotenv';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';

// Monorepo: secrets live in the repo-root .env, but the backend CWD is often
// apps/backend (which may have its own empty .env). Load root first, then
// closer files so local overrides still work.
function loadEnvFiles(): void {
  // Jest setup loads `.env.test` first; do not let monorepo `.env` (Neon) override it.
  if (process.env.NODE_ENV === 'test' || process.env.JEST_WORKER_ID !== undefined) {
    return;
  }
  const paths: string[] = [];
  let dir = process.cwd();
  for (let i = 0; i < 6; i += 1) {
    const candidate = resolve(dir, '.env');
    if (existsSync(candidate)) paths.push(candidate);
    const parent = resolve(dir, '..');
    if (parent === dir) break;
    dir = parent;
  }
  for (const p of paths.reverse()) {
    dotenv.config({ path: p, override: true });
  }
}

loadEnvFiles();

/** Accept redis:// and rediss:// (Upstash TLS). Zod .url() rejects rediss://. */
const redisUrlSchema = z
  .string()
  .min(1)
  .refine((v) => /^rediss?:\/\/.+/i.test(v.trim()), {
    message: 'Must be a redis:// or rediss:// URL (use Upstash "Redis" tab, not REST URL)',
  });

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(4000),

  DATABASE_URL: z.string().url(),

  REDIS_URL: redisUrlSchema.default('redis://localhost:6379'),

  // FIX (SEC-L16): Require ≥32-char JWT secrets in production; reject placeholders.
  JWT_ACCESS_SECRET: z.string().min(32),
  JWT_REFRESH_SECRET: z.string().min(32),
  JWT_ACCESS_EXPIRES_IN: z.string().default('15m'),
  JWT_REFRESH_EXPIRES_IN: z.string().default('7d'),
  BCRYPT_COST: z.coerce.number().int().min(8).max(15).default(12),

  // Explicit allowlist; app.ts also permits localhost / 127.0.0.1 any port for Expo.
  CORS_ORIGIN: z.string().default('http://localhost:8081,http://localhost:8082'),
  RATE_LIMIT_AUTH_MAX: z.coerce.number().int().default(10),
  RATE_LIMIT_AUTH_WINDOW_MS: z.coerce.number().int().default(900000),
  RATE_LIMIT_API_MAX: z.coerce.number().int().default(200),
  RATE_LIMIT_API_WINDOW_MS: z.coerce.number().int().default(60000),

  LOG_LEVEL: z.enum(['error', 'warn', 'info', 'debug', 'verbose']).default('info'),

  // AWS S3 (file storage). AWS_S3_ENDPOINT is for S3-compatible stores
  // such as Cloudflare R2. Leave it empty for real AWS S3.
  AWS_REGION: z.string().default('ap-south-1'),
  AWS_S3_BUCKET: z.string().default('buildflow-dev'),
  AWS_ACCESS_KEY_ID: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
  AWS_SECRET_ACCESS_KEY: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
  AWS_S3_ENDPOINT: z.preprocess((v) => (v === '' ? undefined : v), z.string().url().optional()),
  // Neon Object Storage requires path-style URLs. Leave unset to turn that on
  // automatically when AWS_S3_ENDPOINT is a *.neon.tech host.
  AWS_S3_FORCE_PATH_STYLE: z.preprocess((v) => {
    if (v === '' || v == null) return undefined;
    if (v === true || v === 'true' || v === '1') return true;
    if (v === false || v === 'false' || v === '0') return false;
    return v;
  }, z.boolean().optional()),
  S3_PRESIGN_EXPIRY_SECONDS: z.coerce.number().int().min(60).max(3600).default(900), // 15 min

  // ── Encrypted File Storage abstraction ───────────────────────────
  // Provider: 'local' | 's3' | 'drive'. Switching is a one-line env change.
  // Encrypted bytes are stored at the provider; ciphertext is provider-agnostic.
  FILE_STORAGE_PROVIDER: z.enum(['local', 's3', 'drive']).default('local'),

  // Master key for AES-256-GCM field/file encryption. Must be 32 bytes
  // base64-encoded (generate with: openssl rand -base64 32). Per-company
  // data keys are HKDF-derived from this master so rotation is centralized.
  // When omitted in non-production, a deterministic dev key is used.
  FILE_ENCRYPTION_MASTER_KEY: z
    .preprocess((v) => (v === '' ? undefined : v), z.string().optional()),

  // Local storage (dev / tests)
  FILE_STORAGE_LOCAL_DIR: z.string().default('./.filestore'),

  // Google Drive storage (cheap encrypted file store, swappable to S3/R2/etc later)
  DRIVE_CLIENT_EMAIL: z
    .preprocess((v) => (v === '' ? undefined : v), z.string().email().optional()),
  DRIVE_PRIVATE_KEY: z
    .preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
  DRIVE_ROOT_FOLDER_ID: z
    .preprocess((v) => (v === '' ? undefined : v), z.string().optional()),

  // Tally Prime export (optional ledger name mapping JSON)
  TALLY_LEDGER_MAP: z.string().optional(),

  // SMS provider: auto (MSG91 if set, else Twilio) | msg91 | twilio
  SMS_PROVIDER: z
    .preprocess((v) => (v === '' || v == null ? 'auto' : v), z.enum(['auto', 'msg91', 'twilio']))
    .default('auto'),

  // MSG91 (India OTP via DLT One API / Flow).
  MSG91_AUTH_KEY: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
  MSG91_SENDER_ID: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
  /** MSG91 SMS template / flow template ID (POST /api/v5/flow). */
  MSG91_TEMPLATE_ID: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
  /** Optional Flow ID if template_id is unset. */
  MSG91_FLOW_ID: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
  /** Recipient field name; DLT {#var#} maps to `var` on MSG91 Flow. */
  MSG91_FLOW_OTP_VAR: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()).default('var'),

  // Twilio (WhatsApp + SMS) - optional fallback / non-India
  TWILIO_ACCOUNT_SID: z.string().optional(),
  TWILIO_AUTH_TOKEN: z.string().optional(),
  TWILIO_WHATSAPP_FROM: z.string().optional(),
  TWILIO_SMS_FROM: z.string().optional(),

  // Email OTP delivery - optional (Resend preferred, SMTP fallback)
  RESEND_API_KEY: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
  OTP_EMAIL_FROM: z.preprocess((v) => (v === '' ? undefined : v), z.string().email().optional()),
  SMTP_HOST: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
  SMTP_PORT: z.coerce.number().int().default(587),
  SMTP_SECURE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  SMTP_USER: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
  SMTP_PASS: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),

  // Master OTP (default 111111) — demo phones only outside NODE_ENV=test.
  // Real shops always need a delivered SMS/email OTP.
  OTP_MASTER_CODE: z
    .preprocess((v) => (v === '' ? undefined : v), z.string().regex(/^\d{6}$/).optional())
    .default('111111'),
  OTP_MASTER_ENABLED: z
    .enum(['true', 'false', ''])
    .optional()
    .transform((v) => {
      if (v === 'true') return true;
      if (v === 'false') return false;
      return undefined;
    }),
  /**
   * Comma-separated demo mobiles that may use OTP_MASTER_CODE and skip MSG91/Twilio.
   * Outside NODE_ENV=test, master OTP is rejected for any number not on this list.
   */
  OTP_TEST_PHONES: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),

  // Razorpay - optional
  RAZORPAY_KEY_ID: z.string().optional(),
  RAZORPAY_KEY_SECRET: z.string().optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional(),

  // Stripe (optional, for international payments)
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),

  // Google Maps Platform - optional
  GOOGLE_MAPS_API_KEY: z.string().optional(),

  // Chatbot LLM proxy - optional (OpenAI-compatible endpoint)
  // Treat empty string as undefined (common .env quirk)
  LLM_API_URL: z.preprocess((v) => (v === '' ? undefined : v), z.string().url().optional()),
  LLM_API_KEY: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
  LLM_MODEL: z.string().default('deepseek-v4-flash'),
  /** Inbound PO vision extract (multimodal); chatbot stays on LLM_MODEL. */
  LLM_VISION_MODEL: z.string().default('deepseek-v4-flash'),

  // Expo push notifications - optional
  EXPO_ACCESS_TOKEN: z.string().optional(),

  // Auth / onboarding
  ALLOW_PUBLIC_COMPANY_REGISTRATION: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  INVITE_TOKEN_EXPIRES_DAYS: z.coerce.number().int().min(1).max(30).default(7),
  APP_PUBLIC_URL: z.string().url().default('http://localhost:8081'),

  // Internal ops alerts (new trials, expiring subscriptions)
  INTERNAL_OPS_EMAIL: z.preprocess((v) => (v === '' ? undefined : v), z.string().email().optional()),
  INTERNAL_OPS_WEBHOOK_URL: z.preprocess((v) => (v === '' ? undefined : v), z.string().url().optional()),

  // Trial length in days for new company registrations
  TRIAL_DAYS: z.coerce.number().int().min(1).max(90).default(14),

  /**
   * Optional Google Play reviewer invite code. Empty / unset disables the
   * backdoor (do not ship a default). Production also requires
   * BUYER_PLAY_REVIEW_COMPANY_ID so the code cannot attach to the first
   * ICE_CREAM tenant on the box.
   */
  BUYER_PLAY_REVIEW_CODE: z
    .preprocess((v) => (v === '' ? undefined : v), z.string().min(4).max(32).optional()),
  /** Required in production when BUYER_PLAY_REVIEW_CODE is set. */
  BUYER_PLAY_REVIEW_COMPANY_ID: z
    .preprocess((v) => (v === '' ? undefined : v), z.string().uuid().optional()),
  /** Buyer JWT lifetime after invite-code join (no OTP required later). */
  BUYER_JWT_EXPIRES_IN: z.string().default('365d'),

  // BuildFlow SaaS billing (platform-owned - charges companies for subscriptions)
  SAAS_RAZORPAY_KEY_ID: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
  SAAS_RAZORPAY_KEY_SECRET: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
  SAAS_RAZORPAY_WEBHOOK_SECRET: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
  SAAS_STRIPE_SECRET_KEY: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
  SAAS_STRIPE_WEBHOOK_SECRET: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  // eslint-disable-next-line no-console
  console.error('❌ Invalid environment variables:', parsed.error.flatten().fieldErrors);
  throw new Error('Invalid environment configuration. Check your .env file.');
}

export const env = parsed.data;
export type Env = typeof env;