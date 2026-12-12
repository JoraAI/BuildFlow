-- Learned inbound PO description/SKU → catalog item mappings

CREATE TYPE "InboundCatalogAliasSource" AS ENUM ('INBOUND_PO_ACCEPT', 'MANUAL');

CREATE TABLE "inbound_catalog_aliases" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "normalized_key" TEXT NOT NULL,
    "sku_key" TEXT,
    "resource_id" UUID NOT NULL,
    "source" "InboundCatalogAliasSource" NOT NULL DEFAULT 'INBOUND_PO_ACCEPT',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "inbound_catalog_aliases_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "inbound_catalog_aliases_company_id_normalized_key_key" ON "inbound_catalog_aliases"("company_id", "normalized_key");
CREATE UNIQUE INDEX "inbound_catalog_aliases_company_id_sku_key_key" ON "inbound_catalog_aliases"("company_id", "sku_key");
CREATE INDEX "inbound_catalog_aliases_company_id_idx" ON "inbound_catalog_aliases"("company_id");

ALTER TABLE "inbound_catalog_aliases" ADD CONSTRAINT "inbound_catalog_aliases_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "inbound_catalog_aliases" ADD CONSTRAINT "inbound_catalog_aliases_resource_id_fkey" FOREIGN KEY ("resource_id") REFERENCES "resources"("id") ON DELETE CASCADE ON UPDATE CASCADE;