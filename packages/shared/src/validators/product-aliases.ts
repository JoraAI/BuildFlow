import { z } from 'zod';

export const productAliasScopeSchema = z.enum(['COMPANY', 'CUSTOMER']);
export const productAliasStatusSchema = z.enum([
  'ACTIVE',
  'PENDING_REVIEW',
  'DEACTIVATED',
  'REJECTED',
]);

export const productAliasListQuerySchema = z.object({
  q: z.string().max(200).optional(),
  customerId: z.string().uuid().optional(),
  resourceId: z.string().uuid().optional(),
  scope: productAliasScopeSchema.optional(),
  status: productAliasStatusSchema.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  sort: z
    .enum(['last_used', 'usage', 'created', 'customer', 'sku'])
    .optional()
    .default('last_used'),
});

export const productAliasIdParamsSchema = z.object({
  id: z.string().uuid(),
});

export const productAliasUpsertBodySchema = z.object({
  displayDescription: z.string().min(1).max(500),
  customerProductCode: z.string().max(100).nullable().optional(),
  resourceId: z.string().uuid(),
  customerId: z.string().uuid().nullable().optional(),
  scope: productAliasScopeSchema,
});

export const productAliasPatchBodySchema = z.object({
  resourceId: z.string().uuid().optional(),
  status: productAliasStatusSchema.optional(),
  displayDescription: z.string().min(1).max(500).optional(),
  scope: productAliasScopeSchema.optional(),
  customerId: z.string().uuid().nullable().optional(),
});

export const productAliasPromoteBodySchema = z.object({
  aliasId: z.string().uuid(),
});

export const productAliasLearningQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(30),
  customerId: z.string().uuid().optional(),
  resourceId: z.string().uuid().optional(),
});

export const productAliasDashboardQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(365).default(30),
});

export type ProductAliasListQuery = z.infer<typeof productAliasListQuerySchema>;
export type ProductAliasUpsertBody = z.infer<typeof productAliasUpsertBodySchema>;
export type ProductAliasPatchBody = z.infer<typeof productAliasPatchBodySchema>;