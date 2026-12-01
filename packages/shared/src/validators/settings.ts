/**
 * BuildFlow - Settings validators (shared between frontend & backend).
 */
import { z } from 'zod';
import { InventoryBusinessProfile } from '../inventory-profile';
import { gstinSchema, panSchema } from './common';
import { creditLimitPolicySchema } from './transactions';

const inventoryLanguageEnum = z.enum([
  'en',
  'hi',
  'bn',
  'te',
  'mr',
  'ta',
  'ur',
  'gu',
  'kn',
  'ml',
  'pa',
  'ar',
  'es',
  'fr',
]);

/** Valid inventory business profiles (mirrors the shared enum). */
const inventoryProfileEnum = z.enum([
  InventoryBusinessProfile.RETAIL,
  InventoryBusinessProfile.WHOLESALE,
  InventoryBusinessProfile.DISTRIBUTION,
  InventoryBusinessProfile.TRADING,
  InventoryBusinessProfile.MATERIAL_SUPPLIER,
  InventoryBusinessProfile.EQUIPMENT,
  InventoryBusinessProfile.GENERAL,
]);

export const companyUpdateSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  gstin: gstinSchema,
  pan: panSchema,
  address: z.string().max(500).optional(),
  /** HTTPS URL, logical s3:// key, or null to clear the company logo. */
  logoUrl: z.union([z.string().min(1), z.null()]).optional(),
  state: z.string().min(2).max(50).optional(),
  // INVENTORY_HORIZONTAL_PLATFORM (Phase 0): accepted by the validator for all
  // companies, but the service IGNORES it on construction plans (hidden field).
  inventoryProfile: inventoryProfileEnum.optional(),
  // INVENTORY_HORIZONTAL_PLATFORM (Phase 2.5): credit-limit enforcement policy.
  creditLimitPolicy: creditLimitPolicySchema.optional(),
  // INVENTORY_HORIZONTAL_PLATFORM (Phase 4.4): PO approval thresholds (₹),
  // inventory-only. 0 disables the banding (POs auto-approve like today).
  poAutoApproveBelow: z.number().nonnegative().optional(),
  poOwnerApproveAbove: z.number().nonnegative().optional(),
  // Auditor GST pack cadence (inventory-only; send stays manual).
  auditorPackCadence: z.enum(['MONTHLY', 'QUARTERLY']).optional(),
  auditorPackDay: z.number().int().min(1).max(28).optional(),
  /** When true, auditor packs also include Non-GST (Bill of Supply) invoices. */
  auditorIncludeNonGst: z.boolean().optional(),
  /** Optional multi-unit (alternate UOM). Default false = single base unit only. */
  multiUnitEnabled: z.boolean().optional(),
});

const SYNTHETIC_PHONE_EMAIL_SUFFIX = '@phone.buildflow.local';

export function isSyntheticPhoneEmail(email: string | null | undefined): boolean {
  return Boolean(email?.toLowerCase().endsWith(SYNTHETIC_PHONE_EMAIL_SUFFIX));
}

export const profileContactOtpSchema = z.object({
  channel: z.enum(['email', 'sms']),
  destination: z.string().trim().min(3).max(254),
});

export const myProfileUpdateSchema = z
  .object({
    name: z.string().min(1).max(200).optional(),
    email: z.string().trim().toLowerCase().email('Invalid email').max(254).optional().nullable(),
    phone: z.string().max(20).optional().nullable(),
    /** OTP required when email is added/changed. */
    emailOtp: z.string().trim().min(4).max(12).optional(),
    /** OTP required when phone is added/changed. */
    phoneOtp: z.string().trim().min(4).max(12).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.email === null) {
      // Clearing email is only OK when a phone remains — enforced in service with current user state.
      return;
    }
    if (data.email !== undefined && data.email.endsWith(SYNTHETIC_PHONE_EMAIL_SUFFIX)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['email'],
        message: 'Enter a real email address',
      });
    }
  });

export const logoUploadSchema = z.object({
  filename: z.string().min(1).max(200),
  contentType: z.enum(['image/jpeg', 'image/png', 'image/webp', 'image/heic']),
});

export const ticketCategorySchema = z.enum([
  'PROFILE_CHANGE',
  'COMPANY_CHANGE',
  'INTEGRATION_SETUP',
  'BILLING',
  'BUG',
  'DATA_FIX',
  'OTHER',
]);

export const createTicketSchema = z.object({
  category: ticketCategorySchema,
  subject: z.string().min(3).max(200),
  description: z.string().min(10).max(5000),
  payload: z.record(z.unknown()).optional(),
  scope: z.enum(['COMPANY', 'PLATFORM']).default('COMPANY'),
});

export const updateTicketSchema = z.object({
  status: z.enum(['IN_PROGRESS', 'RESOLVED', 'REJECTED', 'ESCALATED']).optional(),
  resolutionNote: z.string().max(2000).optional(),
  applyChanges: z.boolean().optional(),
});

export const platformLoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
});

export const platformCompanyUpdateSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  gstin: gstinSchema,
  pan: panSchema,
  address: z.string().max(500).optional().nullable(),
  state: z.string().min(2).max(50).optional(),
});

export const platformSubscriptionUpdateSchema = z.object({
  subscriptionPlan: z.enum(['INVENTORY', 'STARTER', 'PROFESSIONAL', 'ENTERPRISE']).optional(),
  subscriptionStatus: z.enum(['TRIAL', 'ACTIVE', 'PAST_DUE', 'CANCELLED', 'EXPIRED']).optional(),
  trialEndsAt: z.string().datetime().optional().nullable(),
});

export const platformUserUpdateSchema = z.object({
  email: z.string().email().optional(),
  name: z.string().min(1).max(200).optional(),
  phone: z.string().max(20).optional().nullable(),
  isActive: z.boolean().optional(),
});

export const platformTicketUpdateSchema = z.object({
  status: z.enum(['IN_PROGRESS', 'RESOLVED', 'REJECTED']).optional(),
  resolutionNote: z.string().max(2000).optional(),
});

export const userRoleUpdateSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  phone: z.string().max(20).optional(),
  role: z.enum([
    'OWNER',
    'PM',
    'DPM',
    'QC',
    'MECHANICAL_MANAGER',
    'STORE_INCHARGE',
    'WEIGHBRIDGE_INCHARGE',
    'SITE_SUPERVISOR',
    'SUPERVISOR',
    'ACCOUNTANT',
    'INVENTORY_MANAGER',
    'AUDITOR',
  ]).optional(),
  isActive: z.boolean().optional(),
});

export const auditQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  userId: z.string().uuid().optional(),
  entityType: z.string().trim().min(1).max(80).optional(),
  action: z.string().trim().min(1).max(40).optional(),
  q: z.string().trim().max(80).optional(),
});

export const integrationProviderSchema = z.enum([
  'TWILIO',
  'RAZORPAY',
  'STRIPE',
  'TALLY',
  'GOOGLE_MAPS',
  'LLM',
  'S3',
]);

export const twilioIntegrationSchema = z.object({
  accountSid: z.string().min(1).optional(),
  authToken: z.string().optional(),
  whatsappFrom: z.string().optional(),
  smsFrom: z.string().optional(),
});

export const razorpayIntegrationSchema = z.object({
  keyId: z.string().min(1).optional(),
  keySecret: z.string().optional(),
  webhookSecret: z.string().optional(),
});

export const stripeIntegrationSchema = z.object({
  secretKey: z.string().optional(),
  webhookSecret: z.string().optional(),
});

export const tallyIntegrationSchema = z.object({
  sales: z.string().optional(),
  purchase: z.string().optional(),
  cgst: z.string().optional(),
  sgst: z.string().optional(),
  igst: z.string().optional(),
  tdsPayable: z.string().optional(),
  retention: z.string().optional(),
  advanceRecovery: z.string().optional(),
  roundOff: z.string().optional(),
  bank: z.string().optional(),
});

export const googleMapsIntegrationSchema = z.object({
  apiKey: z.string().optional(),
});

export const llmIntegrationSchema = z.object({
  apiUrl: z.string().url().optional(),
  apiKey: z.string().optional(),
  model: z.string().optional(),
});

export const s3IntegrationSchema = z.object({
  region: z.string().optional(),
  bucket: z.string().optional(),
  accessKeyId: z.string().optional(),
  secretAccessKey: z.string().optional(),
});

export const saasCheckoutSchema = z.object({
  // ENTERPRISE is contact-sales only (no self-serve checkout amount).
  plan: z.enum(['INVENTORY', 'STARTER', 'PROFESSIONAL']),
  gateway: z.enum(['razorpay', 'stripe']).default('razorpay'),
  interval: z.enum(['MONTHLY', 'YEARLY']).default('MONTHLY'),
});

export const saasIntervalSchema = z.object({
  interval: z.enum(['MONTHLY', 'YEARLY']).nullable(),
});

export type CompanyUpdateInput = z.infer<typeof companyUpdateSchema>;
export type UserRoleUpdateInput = z.infer<typeof userRoleUpdateSchema>;
export type MyProfileUpdateInput = z.infer<typeof myProfileUpdateSchema>;
export type ProfileContactOtpInput = z.infer<typeof profileContactOtpSchema>;

// RPT-C2c: Zod validator for report settings PATCH
export const updateReportSettingsSchema = z.object({
  accentColor: z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'Must be a hex color like #F59E0B').optional(),
  showLogo: z.boolean().optional(),
  showWatermark: z.boolean().optional(),
  footerText: z.string().max(500).optional(),
  // Inventory-only app language preference, stored in the shared settings JSON
  // so construction remains untouched.
  inventoryLanguage: inventoryLanguageEnum.optional(),
  // Inventory Tax Invoice bank / contact block (omit empty values on PDF).
  bankAccountNo: z.string().trim().max(40).optional().nullable(),
  bankBeneficiaryName: z.string().trim().max(200).optional().nullable(),
  bankName: z.string().trim().max(200).optional().nullable(),
  bankBranch: z.string().trim().max(300).optional().nullable(),
  bankIfsc: z.string().trim().max(20).optional().nullable(),
  companyPhone: z.string().trim().max(30).optional().nullable(),
  companyEmail: z.union([z.string().trim().email().max(200), z.literal(''), z.null()]).optional(),
  fssaiLicenceNo: z.string().trim().max(50).optional().nullable(),
  /** ICE_CREAM: default trade discount % off MRP for distributor parties. */
  distributorDiscountPct: z.coerce.number().min(0).max(100).optional().nullable(),
  /** ICE_CREAM: default trade discount % off MRP for customer parties. */
  customerDiscountPct: z.coerce.number().min(0).max(100).optional().nullable(),
});
export type CreateTicketInput = z.infer<typeof createTicketSchema>;
export type UpdateTicketInput = z.infer<typeof updateTicketSchema>;
export type PlatformLoginInput = z.infer<typeof platformLoginSchema>;
export type PlatformCompanyUpdateInput = z.infer<typeof platformCompanyUpdateSchema>;
export type PlatformSubscriptionUpdateInput = z.infer<typeof platformSubscriptionUpdateSchema>;
export type PlatformUserUpdateInput = z.infer<typeof platformUserUpdateSchema>;
export type PlatformTicketUpdateInput = z.infer<typeof platformTicketUpdateSchema>;
export type IntegrationProviderInput = z.infer<typeof integrationProviderSchema>;
export type TwilioIntegrationInput = z.infer<typeof twilioIntegrationSchema>;
export type RazorpayIntegrationInput = z.infer<typeof razorpayIntegrationSchema>;
export type StripeIntegrationInput = z.infer<typeof stripeIntegrationSchema>;
export type TallyIntegrationInput = z.infer<typeof tallyIntegrationSchema>;
export type GoogleMapsIntegrationInput = z.infer<typeof googleMapsIntegrationSchema>;
export type LlmIntegrationInput = z.infer<typeof llmIntegrationSchema>;
export type S3IntegrationInput = z.infer<typeof s3IntegrationSchema>;
export type SaasCheckoutInput = z.infer<typeof saasCheckoutSchema>;