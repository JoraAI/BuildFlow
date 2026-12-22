-- Product alias intelligence: customer scope, status, audit, usage

CREATE TYPE "InboundCatalogAliasScope" AS ENUM ('COMPANY', 'CUSTOMER');
CREATE TYPE "InboundCatalogAliasStatus" AS ENUM ('ACTIVE', 'PENDING_REVIEW', 'DEACTIVATED', 'REJECTED');
CREATE TYPE "InboundCatalogAliasEventType" AS ENUM (
  'CREATED',
  'CORRECTED',
  'REUSED',
  'DEACTIVATED',
  'REACTIVATED',
  'PROMOTED_COMPANY',
  'REJECTED',
  'SPEC_CONFLICT',
  'APPROVED'
);

ALTER TYPE "InboundCatalogAliasSource" ADD VALUE IF NOT EXISTS 'ASSISTANT';
ALTER TYPE "InboundCatalogAliasSource" ADD VALUE IF NOT EXISTS 'ADMIN_UI';

ALTER TABLE "inbound_catalog_aliases"
  ADD COLUMN "customer_scope_key" TEXT NOT NULL DEFAULT 'COMPANY',
  ADD COLUMN "customer_id" UUID,
  ADD COLUMN "scope" "InboundCatalogAliasScope" NOT NULL DEFAULT 'COMPANY',
  ADD COLUMN "status" "InboundCatalogAliasStatus" NOT NULL DEFAULT 'ACTIVE',
  ADD COLUMN "display_description" TEXT,
  ADD COLUMN "customer_product_code" TEXT,
  ADD COLUMN "spec_snapshot" JSONB,
  ADD COLUMN "usage_count" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "last_used_at" TIMESTAMPTZ,
  ADD COLUMN "created_by_user_id" UUID,
  ADD COLUMN "updated_by_user_id" UUID;

UPDATE "inbound_catalog_aliases"
SET
  "customer_scope_key" = 'COMPANY',
  "scope" = 'COMPANY',
  "status" = 'ACTIVE',
  "display_description" = "normalized_key"
WHERE "customer_scope_key" = 'COMPANY';

DROP INDEX IF EXISTS "inbound_catalog_aliases_company_id_normalized_key_key";
DROP INDEX IF EXISTS "inbound_catalog_aliases_company_id_sku_key_key";

CREATE UNIQUE INDEX "inbound_catalog_aliases_company_id_customer_scope_key_normalized_key_key"
  ON "inbound_catalog_aliases"("company_id", "customer_scope_key", "normalized_key");

CREATE UNIQUE INDEX "inbound_catalog_aliases_company_id_customer_scope_key_sku_key_key"
  ON "inbound_catalog_aliases"("company_id", "customer_scope_key", "sku_key")
  WHERE "sku_key" IS NOT NULL;

CREATE INDEX "inbound_catalog_aliases_company_id_status_idx" ON "inbound_catalog_aliases"("company_id", "status");
CREATE INDEX "inbound_catalog_aliases_company_id_customer_id_idx" ON "inbound_catalog_aliases"("company_id", "customer_id");
CREATE INDEX "inbound_catalog_aliases_company_id_resource_id_idx" ON "inbound_catalog_aliases"("company_id", "resource_id");
CREATE INDEX "inbound_catalog_aliases_company_id_last_used_at_idx" ON "inbound_catalog_aliases"("company_id", "last_used_at");

ALTER TABLE "inbound_catalog_aliases"
  ADD CONSTRAINT "inbound_catalog_aliases_customer_id_fkey"
  FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "inbound_catalog_alias_events" (
  "id" UUID NOT NULL,
  "company_id" UUID NOT NULL,
  "alias_id" UUID,
  "event_type" "InboundCatalogAliasEventType" NOT NULL,
  "payload" JSONB NOT NULL DEFAULT '{}',
  "actor_user_id" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "inbound_catalog_alias_events_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "inbound_catalog_alias_events_company_id_created_at_idx"
  ON "inbound_catalog_alias_events"("company_id", "created_at");
CREATE INDEX "inbound_catalog_alias_events_company_id_event_type_idx"
  ON "inbound_catalog_alias_events"("company_id", "event_type");
CREATE INDEX "inbound_catalog_alias_events_alias_id_idx" ON "inbound_catalog_alias_events"("alias_id");

ALTER TABLE "inbound_catalog_alias_events"
  ADD CONSTRAINT "inbound_catalog_alias_events_company_id_fkey"
  FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "inbound_catalog_alias_events"
  ADD CONSTRAINT "inbound_catalog_alias_events_alias_id_fkey"
  FOREIGN KEY ("alias_id") REFERENCES "inbound_catalog_aliases"("id") ON DELETE SET NULL ON UPDATE CASCADE;