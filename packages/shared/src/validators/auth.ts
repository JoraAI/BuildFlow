/**
 * BuildFlow - Auth Zod validators
 */
import { z } from 'zod';
import { gstinSchema, panSchema, phoneSchema, normalizeGstinValue } from './common';
import { inventoryVerticalSchema } from './inventory-catalog';

/** Strong-ish password: 8+ chars, 1 upper, 1 lower, 1 number. */
export const PASSWORD_RULES = [
  { id: 'min', label: 'At least 8 characters', test: (v: string) => v.length >= 8 },
  { id: 'max', label: 'At most 128 characters', test: (v: string) => v.length <= 128 },
  { id: 'upper', label: 'One uppercase letter', test: (v: string) => /[A-Z]/.test(v) },
  { id: 'lower', label: 'One lowercase letter', test: (v: string) => /[a-z]/.test(v) },
  { id: 'number', label: 'One number', test: (v: string) => /[0-9]/.test(v) },
] as const;

export function getPasswordFormatError(value: string): string | undefined {
  return PASSWORD_RULES.find((r) => !r.test(value))?.label;
}

export function isPasswordValid(value: string): boolean {
  return PASSWORD_RULES.every((r) => r.test(value));
}

export const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(128)
  .regex(/[A-Z]/, 'Must contain an uppercase letter')
  .regex(/[a-z]/, 'Must contain a lowercase letter')
  .regex(/[0-9]/, 'Must contain a number');

export const emailSchema = z.string().trim().toLowerCase().email('Invalid email').max(254);

/** Login / invite / buyer OTP — always 6 digits (Construction ERP + Inventory + buyer). */
export const OTP_DIGITS = 6 as const;
export const otpCodeSchema = z
  .string()
  .trim()
  .regex(new RegExp(`^\\d{${OTP_DIGITS}}$`), `OTP must be ${OTP_DIGITS} digits`);

const optionalEmail = z
  .union([emailSchema, z.literal('')])
  .optional()
  .transform((v) => (v ? v : undefined));

const optionalPhone = z
  .union([phoneSchema, z.literal('')])
  .optional()
  .transform((v) => (v ? v : undefined));

/* ------------------------------------------------------------------ */
/* POST /api/auth/register - company + owner creation (setup only)     */
/* ------------------------------------------------------------------ */

export const registerCompanySchema = z
  .object({
    // Company
    companyName: z
      .string()
      .trim()
      .min(2, 'Company name must be at least 2 characters')
      .max(120, 'Company name is too long'),
  // Normalize on validate so blank never reaches the DB as '' (unique on companies.gstin).
    gstin: gstinSchema.transform((v) => normalizeGstinValue(v)),
    pan: panSchema,
    address: z.string().trim().max(500, 'Address is too long').optional().or(z.literal('')),
    state: z
      .string()
      .trim()
      .min(2, 'State is required')
      .max(60, 'State is too long'),

    // Owner — email or mobile (at least one required)
    ownerName: z
      .string()
      .trim()
      .min(2, 'Owner name must be at least 2 characters')
      .max(120, 'Owner name is too long'),
    ownerEmail: optionalEmail,
    ownerPhone: optionalPhone,
    // Unused for login (OTP). Kept optional for older clients.
    password: z
      .union([passwordSchema, z.literal('')])
      .optional()
      .transform((v) => (v ? v : undefined)),

    // INVENTORY_PRODUCT: dedicated inventory signup path
    product: z.enum(['inventory', 'construction']).default('construction'),
    inventoryVertical: inventoryVerticalSchema.optional(),
  })
  .superRefine((d, ctx) => {
    if (d.product === 'inventory') {
      if (!d.ownerPhone) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Mobile number is required',
          path: ['ownerPhone'],
        });
      }
      if (!d.inventoryVertical) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Select an inventory vertical',
          path: ['inventoryVertical'],
        });
      }
      return;
    }
    if (!d.ownerEmail && !d.ownerPhone) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Owner email or mobile number is required',
        path: ['ownerEmail'],
      });
    }
  });

export type RegisterCompanyInput = z.infer<typeof registerCompanySchema>;

/* ------------------------------------------------------------------ */
/* POST /api/auth/refresh                                              */
/* ------------------------------------------------------------------ */

export const refreshSchema = z.object({
  /** Optional when the httpOnly cookie carries the refresh token (web). */
  refreshToken: z.string().min(1).optional(),
});

export type RefreshInput = z.infer<typeof refreshSchema>;

/* ------------------------------------------------------------------ */
/* POST /api/auth/forgot-password (stub for Phase 1)                   */
/* ------------------------------------------------------------------ */

export const forgotPasswordSchema = z.object({
  email: emailSchema,
});

export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;

/* ------------------------------------------------------------------ */
/* Invite-based team signup                                            */
/* ------------------------------------------------------------------ */

export const inviteRoleSchema = z.enum([
  'OWNER',
  'PM',
  'DPM',
  'QC',
  'MECHANICAL_MANAGER',
  'STORE_INCHARGE',
  'WEIGHBRIDGE_INCHARGE',
  'SITE_SUPERVISOR',
  'ACCOUNTANT',
  'INVENTORY_MANAGER',
  'AUDITOR',
]);

export const switchCompanySchema = z.object({
  companyId: z.string().uuid(),
});
export type SwitchCompanyInput = z.infer<typeof switchCompanySchema>;

export const createUserInviteSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    email: optionalEmail,
    phone: optionalPhone,
    role: inviteRoleSchema.default('PM'),
  })
  .refine((d) => Boolean(d.email || d.phone), {
    message: 'Email or mobile number is required',
    path: ['email'],
  });

export type CreateUserInviteInput = z.infer<typeof createUserInviteSchema>;

/** Owner creates a ready-to-use login (password shared out-of-band). */
export const createTeamUserSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    email: optionalEmail,
    phone: optionalPhone,
    password: passwordSchema,
    role: inviteRoleSchema.default('PM'),
  })
  .refine((d) => Boolean(d.email || d.phone), {
    message: 'Email or mobile number is required',
    path: ['email'],
  });

export type CreateTeamUserInput = z.infer<typeof createTeamUserSchema>;

export const sendInviteOtpSchema = z.object({
  token: z.string().min(16).max(256),
});

export type SendInviteOtpInput = z.infer<typeof sendInviteOtpSchema>;

/** Send login OTP to email or mobile (same identifier field as login). */
export const sendLoginOtpSchema = z.object({
  email: z.string().trim().min(3, 'Enter email or mobile number').max(254),
});

export type SendLoginOtpInput = z.infer<typeof sendLoginOtpSchema>;

/**
 * Accept invite: name + OTP (email or phone locked on invite).
 * Password is not collected — login is OTP-only.
 */
export const acceptInviteSchema = z.object({
  token: z.string().min(16).max(256),
  name: z.string().trim().min(2).max(120),
  otp: otpCodeSchema,
});

export type AcceptInviteInput = z.infer<typeof acceptInviteSchema>;

/** Login: email or mobile + OTP only. */
export const loginSchema = z.object({
  email: z.string().trim().min(3, 'Enter email or mobile number').max(254),
  otp: otpCodeSchema,
});

export type LoginInput = z.infer<typeof loginSchema>;