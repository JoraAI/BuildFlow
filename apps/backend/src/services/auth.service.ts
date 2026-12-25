/**
 * BuildFlow - Auth service (business logic).
 *
 * register, login, refresh, logout, me.
 * Issues access + refresh tokens; blacklist refresh on logout.
 */
import { prisma } from '../lib/prisma';
import { ApiError } from '../utils/errors';
import { hashPassword } from '../utils/password';
import {
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
  getTokenTtlSeconds,
  expiresInSeconds,
} from '../utils/jwt';
import { blacklistToken, isTokenBlacklisted } from '../lib/redis';
import { recordAudit } from '../utils/audit';
import { initializeTrial, notifyNewTrialSignup } from './subscription.service';
import { env } from '../config/env';
import {
  Role,
  INVENTORY_DEFAULT_PROJECT,
  InventoryBusinessProfile,
  type InventoryVertical,
  normalizeGstinValue,
} from '@buildflow/shared';
import { SubscriptionPlan } from '@prisma/client';
import type { RegisterCompanyInput, LoginInput } from '@buildflow/shared';

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

export interface AuthResponse {
  user: {
    id: string;
    name: string;
    email: string;
    role: Role;
    companyId: string;
    companyName: string;
    phone: string | null;
    companyLogoUrl: string | null;
    permissions: string[]; // resolved permissions for this role
    // INVENTORY_PRODUCT: product mode + modules surfaced to the app shell
    productMode: 'construction' | 'inventory';
    defaultProjectId: string | null;
    enabledModules: string[];
    subscriptionPlan: string;
    // INVENTORY_HORIZONTAL_PLATFORM (Phase 0): null on construction plans.
    inventoryProfile: InventoryBusinessProfile | null;
    inventoryVertical?: string | null;
    auditorMemberships?: Array<{
      companyId: string;
      companyName: string;
      inventoryVertical: string | null;
      inventoryProfile: string | null;
      subscriptionPlan: string;
      openPackCount: number;
    }>;
  };
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

export type RegisterCompanyResult = {
  user: AuthResponse['user'];
  needsOtp: boolean;
  destination?: string;
  phone?: string | null;
  otp?: {
    destinationMasked: string;
    expiresInSec: number;
    channel: 'sms' | 'email';
    devCode?: string;
  };
} & Partial<AuthTokens>;

function profileForVertical(vertical: InventoryVertical): InventoryBusinessProfile {
  if (vertical === 'RETAILER') return InventoryBusinessProfile.RETAIL;
  // Wholesaler + manufacturer default to wholesale profile.
  return InventoryBusinessProfile.WHOLESALE;
}

async function toPublicUser(
  user: {
    id: string;
    name: string;
    email: string;
    phone: string | null;
    role: Role;
    companyId: string;
    company: {
      name: string;
      logoUrl: string | null;
      subscriptionPlan: string;
      defaultProjectId: string | null;
      inventoryProfile: InventoryBusinessProfile | null;
      inventoryVertical: string | null;
    };
  },
) {
  const { resolveLogoDisplayUrl } = await import('./settings.service');
  const { getRolePermissions } = await import('../lib/permissions');
  const [companyLogoUrl, permissions] = await Promise.all([
    resolveLogoDisplayUrl(user.companyId, user.company.logoUrl),
    getRolePermissions(user.companyId, user.role),
  ]);
  const { getProductMode, PLAN_MODULES } = await import('@buildflow/shared');
  const productMode = getProductMode(user.company.subscriptionPlan);
  const planKey = user.company.subscriptionPlan as keyof typeof PLAN_MODULES;
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    role: user.role,
    companyId: user.companyId,
    companyName: user.company.name,
    companyLogoUrl,
    permissions,
    productMode,
    defaultProjectId: user.company.defaultProjectId,
    enabledModules: [...(PLAN_MODULES[planKey] ?? PLAN_MODULES.STARTER)],
    subscriptionPlan: user.company.subscriptionPlan,
    // Hidden (null) for construction; inventory tenants get their profile.
    inventoryProfile:
      productMode === 'inventory'
        ? (user.company.inventoryProfile ?? InventoryBusinessProfile.GENERAL)
        : null,
    // INVENTORY_KIRANA_RETAIL_WHOLESALE (Phase 11.2): vertical on the auth user
    // so mobile can gate batch/expiry surfaces without an extra settings call.
    inventoryVertical:
      productMode === 'inventory' ? (user.company.inventoryVertical ?? null) : null,
    auditorMemberships:
      user.role === 'AUDITOR'
        ? await (await import('./auditor.service')).listAuditorMemberships(user.id)
        : undefined,
  };
}

const ACCESS_EXPIRES_SECONDS = expiresInSeconds(env.JWT_ACCESS_EXPIRES_IN);

function issueTokens(payload: { sub: string; companyId: string; role: Role }): AuthTokens {
  const accessToken = signAccessToken(payload);
  const refreshToken = signRefreshToken(payload);
  return { accessToken, refreshToken, expiresIn: ACCESS_EXPIRES_SECONDS };
}

/* ------------------------------------------------------------------ */
/* register                                                            */
/* ------------------------------------------------------------------ */

export async function registerCompany(
  input: RegisterCompanyInput,
  ipAddress?: string,
): Promise<RegisterCompanyResult> {
  if (!env.ALLOW_PUBLIC_COMPANY_REGISTRATION) {
    throw ApiError.forbidden('Public company registration is disabled. Contact sales to get started.');
  }

  const { normalizePhone, phoneLookupVariants } = await import('@buildflow/shared');
  const ownerPhone = input.ownerPhone ? normalizePhone(input.ownerPhone) : null;
  let ownerEmail = input.ownerEmail?.toLowerCase() || null;

  if (!ownerEmail && !ownerPhone) {
    throw ApiError.badRequest('Owner email or mobile number is required');
  }

  if (!ownerEmail && ownerPhone) {
    const digits = ownerPhone.replace(/\D/g, '');
    ownerEmail = `u.${digits}@phone.buildflow.local`;
  }

  if (ownerEmail) {
    const existingEmail = await prisma.user.findFirst({
      where: { email: ownerEmail, isActive: true },
      select: { id: true },
    });
    if (existingEmail) throw ApiError.conflict('Email already registered');
  }

  if (ownerPhone) {
    const variants = phoneLookupVariants(ownerPhone);
    const existingPhone = await prisma.user.findFirst({
      where: { phone: { in: variants }, isActive: true },
      select: { id: true },
    });
    if (existingPhone) throw ApiError.conflict('Mobile number already registered');

    // Free inactive accounts that still hold this phone/email so signup can proceed.
    const inactive = await prisma.user.findMany({
      where: {
        isActive: false,
        OR: [
          ...(ownerEmail ? [{ email: ownerEmail }] : []),
          { phone: { in: variants } },
        ],
      },
      select: { id: true },
    });
    for (const u of inactive) {
      await prisma.user.update({
        where: { id: u.id },
        data: {
          email: `deleted.${u.id.replace(/-/g, '')}@deleted.buildflow.local`,
          phone: null,
        },
      });
    }
  } else if (ownerEmail) {
    const inactiveEmail = await prisma.user.findFirst({
      where: { email: ownerEmail, isActive: false },
      select: { id: true },
    });
    if (inactiveEmail) {
      await prisma.user.update({
        where: { id: inactiveEmail.id },
        data: {
          email: `deleted.${inactiveEmail.id.replace(/-/g, '')}@deleted.buildflow.local`,
          phone: null,
        },
      });
    }
  }

  // INVENTORY_PRODUCT: dedicated inventory signup path creates an INVENTORY
  // company (no construction modules) with a hidden default STORE project.
  const isInventory = input.product === 'inventory';

  const { generateRandomPassword } = await import('./otp.service');
  const passwordHash = await hashPassword(input.password ?? generateRandomPassword());

  const inventoryVertical = isInventory ? input.inventoryVertical : undefined;

  const gstinForDb = normalizeGstinValue(input.gstin);
  if (!gstinForDb) {
    // One-time legacy rows used ''; migration clears them — safe to run when column is nullable.
    try {
      await prisma.$executeRaw`UPDATE companies SET gstin = NULL WHERE gstin = ''`;
    } catch {
      /* Migration may not be applied yet; migrate deploy on deploy/start. */
    }
  } else {
    const gstinTaken = await prisma.company.findFirst({
      where: { gstin: gstinForDb },
      select: { id: true },
    });
    if (gstinTaken) {
      throw ApiError.conflict('This GSTIN is already registered to another company.');
    }
  }

  const company = await prisma.company.create({
    data: {
      name: input.companyName,
      gstin: gstinForDb,
      pan: input.pan || '',
      address: input.address || null,
      state: input.state,
      ...(isInventory
        ? {
            subscriptionPlan: SubscriptionPlan.INVENTORY,
            ...(inventoryVertical
              ? {
                  inventoryVertical,
                  inventoryProfile: profileForVertical(inventoryVertical),
                }
              : {}),
          }
        : {}),
    },
  });

  await initializeTrial(
    company.id,
    isInventory ? SubscriptionPlan.INVENTORY : SubscriptionPlan.STARTER,
  );

  const owner = await prisma.user.create({
    data: {
      companyId: company.id,
      name: input.ownerName,
      email: ownerEmail!,
      phone: ownerPhone,
      passwordHash,
      role: Role.OWNER,
    },
  });

  // INVENTORY_PRODUCT: auto-create the single default store project + set FK.
  let defaultProjectId: string | null = null;
  if (isInventory) {
    const store = await prisma.project.create({
      data: {
        companyId: company.id,
        name: INVENTORY_DEFAULT_PROJECT.name,
        code: INVENTORY_DEFAULT_PROJECT.code,
        type: 'MINI',
        status: 'IN_PROGRESS',
        clientName: input.companyName,
        budget: 0,
        createdBy: owner.id,
      },
    });
    await prisma.company.update({
      where: { id: company.id },
      data: { defaultProjectId: store.id },
    });
    defaultProjectId = store.id;
  }

  await recordAudit({
    companyId: company.id,
    userId: owner.id,
    action: 'CREATE',
    entityType: 'company',
    entityId: company.id,
    newValue: {
      name: company.name,
      product: input.product,
      ownerContact: ownerPhone ?? ownerEmail,
      inventoryVertical: inventoryVertical ?? null,
    },
    ipAddress,
  });

  void notifyNewTrialSignup(company.id, company.name, ownerPhone ?? owner.email);

  const publicUser = await toPublicUser({
    id: owner.id,
    name: owner.name,
    email: owner.email,
    phone: owner.phone,
    role: owner.role,
    companyId: company.id,
    company: {
      name: company.name,
      logoUrl: company.logoUrl ?? null,
      subscriptionPlan: isInventory ? SubscriptionPlan.INVENTORY : SubscriptionPlan.STARTER,
      defaultProjectId,
      inventoryProfile: isInventory
        ? (inventoryVertical
          ? profileForVertical(inventoryVertical)
          : (company.inventoryProfile ?? InventoryBusinessProfile.GENERAL))
        : null,
      inventoryVertical: isInventory ? (inventoryVertical ?? company.inventoryVertical ?? null) : null,
    },
  });

  const otpDestination = ownerPhone ?? ownerEmail!;
  const otp = await sendLoginOtp(otpDestination);
  return {
    user: publicUser,
    needsOtp: true,
    destination: otpDestination,
    phone: ownerPhone ?? null,
    otp: {
      destinationMasked: otp.destinationMasked,
      expiresInSec: otp.expiresInSec,
      channel: otp.channel,
      ...(otp.devCode ? { devCode: otp.devCode } : {}),
    },
  };
}

/* ------------------------------------------------------------------ */
/* login                                                               */
/* ------------------------------------------------------------------ */

export async function login(
  input: LoginInput,
  ipAddress?: string,
): Promise<AuthResponse> {
  const identifier = input.email.trim();
  const companySelect = {
    name: true,
    logoUrl: true,
    subscriptionPlan: true,
    defaultProjectId: true,
    inventoryProfile: true,
    inventoryVertical: true,
  } as const;

  const user = identifier.includes('@')
    ? await prisma.user.findUnique({
        where: { email: identifier.toLowerCase() },
        include: { company: { select: companySelect } },
      })
    : await (async () => {
        const { phoneLookupVariants } = await import('@buildflow/shared');
        const variants = phoneLookupVariants(identifier);
        const active = await prisma.user.findFirst({
          where: { phone: { in: variants }, isActive: true },
          include: { company: { select: companySelect } },
        });
        if (active) return active;
        // Surface a clear deactivated error instead of "invalid credentials".
        return prisma.user.findFirst({
          where: { phone: { in: variants } },
          include: { company: { select: companySelect } },
          orderBy: { createdAt: 'desc' },
        });
      })();

  if (!user) {
    if (!identifier.includes('@')) {
      const { acceptPendingPhoneInvite } = await import('./invite.service');
      const joined = await acceptPendingPhoneInvite(identifier, input.otp, ipAddress);
      if (joined) return joined;
    }
    throw ApiError.unauthorized('Invalid email/mobile or OTP');
  }

  const { consumeOtp } = await import('./otp.service');
  if (identifier.includes('@')) {
    const email = identifier.toLowerCase();
    const { normalizePhone } = await import('@buildflow/shared');
    const phoneOnly = email.endsWith('@phone.buildflow.local') && user.phone;
    await consumeOtp({
      purpose: 'login',
      key: email,
      code: input.otp,
      expectedDestination: phoneOnly ? normalizePhone(user.phone!) : email,
    });
  } else {
    const { normalizePhone } = await import('@buildflow/shared');
    const phone = normalizePhone(identifier);
    await consumeOtp({
      purpose: 'login',
      key: phone,
      code: input.otp,
      expectedDestination: phone,
    });
  }

  if (!user.isActive) throw ApiError.forbidden('Account is deactivated');

  // Multi-shop auditor: attaching a pending invite for this phone (Sign in path).
  let sessionCompanyId = user.companyId;
  let sessionUser = user;
  if (!identifier.includes('@') && user.role === 'AUDITOR') {
    const { attachPendingAuditorInviteOnLogin } = await import('./invite.service');
    const attachedCompanyId = await attachPendingAuditorInviteOnLogin(user.id, identifier);
    if (attachedCompanyId) {
      sessionCompanyId = attachedCompanyId;
      sessionUser = await prisma.user.findUniqueOrThrow({
        where: { id: user.id },
        include: { company: { select: companySelect } },
      });
    }
  }

  const payload = { sub: sessionUser.id, companyId: sessionCompanyId, role: sessionUser.role };
  const tokens = issueTokens(payload);

  await recordAudit({
    companyId: sessionCompanyId,
    userId: sessionUser.id,
    action: 'LOGIN',
    entityType: 'user',
    entityId: sessionUser.id,
    ipAddress,
  });

  return {
    user: await toPublicUser(sessionUser),
    ...tokens,
  };
}

export async function sendLoginOtp(identifierRaw: string): Promise<{
  sent: true;
  expiresInSec: number;
  destinationMasked: string;
  /** @deprecated use destinationMasked */
  phoneMasked: string;
  channel: 'sms' | 'email';
  devCode?: string;
}> {
  const identifier = identifierRaw.trim();
  const { issueOtp } = await import('./otp.service');

  if (identifier.includes('@')) {
    const email = identifier.toLowerCase();
    const user = await prisma.user.findFirst({
      where: { email, isActive: true },
      select: { id: true, companyId: true, email: true },
    });
    const fakeMasked = (() => {
      const [local, domain] = email.split('@');
      if (!domain || !local) return '***';
      return `${local.slice(0, Math.min(2, local.length))}***@${domain}`;
    })();
    if (!user?.email) {
      return {
        sent: true,
        expiresInSec: 600,
        channel: 'email',
        destinationMasked: fakeMasked,
        phoneMasked: fakeMasked,
      };
    }

    const result = await issueOtp({
      purpose: 'login',
      key: email,
      channel: 'email',
      destination: email,
      companyId: user.companyId,
      messagePrefix: 'StaffingPros: Your BuildFlow login code is',
      emailSubject: 'Your BuildFlow login code',
    });
    return {
      ...result,
      channel: 'email',
      phoneMasked: result.destinationMasked,
    };
  }

  const { normalizePhone, phoneLookupVariants } = await import('@buildflow/shared');
  const phone = normalizePhone(identifier);
  const digits = phone.replace(/\D/g, '');
  const variants = phoneLookupVariants(phone);
  const fakeMasked = digits.length >= 4 ? `******${digits.slice(-4)}` : '******';

  const user = await prisma.user.findFirst({
    where: { phone: { in: variants }, isActive: true },
    select: { id: true, companyId: true, phone: true },
  });
  let companyId = user?.companyId ?? null;
  if (!companyId) {
    const { findPendingInviteByPhone } = await import('./invite.service');
    const pending = await findPendingInviteByPhone(phone);
    companyId = pending?.companyId ?? null;
  }
  if (!companyId) {
    return {
      sent: true,
      expiresInSec: 600,
      channel: 'sms',
      destinationMasked: fakeMasked,
      phoneMasked: fakeMasked,
    };
  }

  const result = await issueOtp({
    purpose: 'login',
    key: phone,
    channel: 'sms',
    destination: phone,
    companyId,
    messagePrefix: 'StaffingPros: Your BuildFlow login code is',
  });

  return {
    ...result,
    channel: 'sms',
    phoneMasked: result.destinationMasked,
  };
}

/* ------------------------------------------------------------------ */
/* refresh                                                             */
/* ------------------------------------------------------------------ */

export async function refresh(refreshToken: string): Promise<AuthTokens> {
  let decoded;
  try {
    decoded = verifyRefreshToken(refreshToken);
  } catch {
    throw ApiError.unauthorized('Invalid refresh token');
  }

  if (decoded.type !== 'refresh') throw ApiError.unauthorized('Wrong token type');
  if (await isTokenBlacklisted(decoded.tid)) {
    throw ApiError.unauthorized('Refresh token revoked');
  }

  const user = await prisma.user.findUnique({
    where: { id: decoded.sub },
    select: { id: true, isActive: true, companyId: true, role: true },
  });
  if (!user || !user.isActive) throw ApiError.unauthorized('User no longer active');

  const ttl = getTokenTtlSeconds(refreshToken) || 7 * 24 * 60 * 60;
  await blacklistToken(decoded.tid, ttl);

  return issueTokens({ sub: user.id, companyId: user.companyId, role: user.role });
}

/* ------------------------------------------------------------------ */
/* logout                                                              */
/* ------------------------------------------------------------------ */

export async function logout(
  refreshToken: string | undefined,
  accessTokenId?: string,
): Promise<void> {
  if (accessTokenId) {
    try {
      await blacklistToken(accessTokenId, expiresInSeconds(env.JWT_ACCESS_EXPIRES_IN) || 15 * 60);
    } catch {
      // Redis unavailable — still clear the refresh token below.
    }
  }
  if (!refreshToken) return;
  try {
    const decoded = verifyRefreshToken(refreshToken);
    const ttl = getTokenTtlSeconds(refreshToken) || 7 * 24 * 60 * 60;
    await blacklistToken(decoded.tid, ttl);
  } catch {
    // Invalid token - nothing to blacklist.
  }
}

/* ------------------------------------------------------------------ */
/* me                                                                  */
/* ------------------------------------------------------------------ */

export async function me(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: {
      company: {
        select: {
          name: true,
          logoUrl: true,
          subscriptionPlan: true,
          defaultProjectId: true,
          inventoryProfile: true,
          inventoryVertical: true,
        },
      },
    },
  });
  if (!user) throw ApiError.notFound('User not found');
  return toPublicUser(user);
}

/** Auditor multi-shop switch — re-homes JWT companyId to a linked membership. */
export async function switchCompany(userId: string, companyId: string): Promise<AuthResponse> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, role: true, isActive: true },
  });
  if (!user?.isActive) throw ApiError.unauthorized('User no longer active');
  if (user.role !== 'AUDITOR') throw ApiError.forbidden('Only auditors can switch companies');

  const membership = await prisma.auditorMembership.findUnique({
    where: { userId_companyId: { userId, companyId } },
  });
  if (!membership?.isActive) throw ApiError.forbidden('No auditor access to this shop');

  await prisma.user.update({ where: { id: userId }, data: { companyId } });
  const refreshed = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    include: {
      company: {
        select: {
          name: true,
          logoUrl: true,
          subscriptionPlan: true,
          defaultProjectId: true,
          inventoryProfile: true,
          inventoryVertical: true,
        },
      },
    },
  });
  const publicUser = await toPublicUser(refreshed);
  const tokens = issueTokens({
    sub: refreshed.id,
    companyId: refreshed.companyId,
    role: refreshed.role,
  });
  return { user: publicUser, ...tokens };
}