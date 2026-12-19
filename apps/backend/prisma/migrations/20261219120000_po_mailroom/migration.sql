-- PO mailroom: per-line ship-by SLA + external invoice staging docs
ALTER TABLE "sales_order_lines" ADD COLUMN IF NOT EXISTS "promised_ship_by" DATE;

CREATE TYPE "ExternalDispatchDocumentStatus" AS ENUM ('PENDING', 'REVIEW', 'APPLIED', 'REJECTED');

CREATE TABLE IF NOT EXISTS "external_dispatch_documents" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "inbound_order_message_id" UUID,
    "sales_order_id" UUID NOT NULL,
    "filename" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "status" "ExternalDispatchDocumentStatus" NOT NULL DEFAULT 'REVIEW',
    "extract_json" JSONB,
    "match_json" JSONB,
    "created_by" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "external_dispatch_documents_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "external_dispatch_documents_company_id_sales_order_id_idx" ON "external_dispatch_documents"("company_id", "sales_order_id");
CREATE INDEX IF NOT EXISTS "external_dispatch_documents_company_id_status_idx" ON "external_dispatch_documents"("company_id", "status");

ALTER TABLE "external_dispatch_documents" DROP CONSTRAINT IF EXISTS "external_dispatch_documents_company_id_fkey";
ALTER TABLE "external_dispatch_documents" ADD CONSTRAINT "external_dispatch_documents_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "external_dispatch_documents" DROP CONSTRAINT IF EXISTS "external_dispatch_documents_inbound_order_message_id_fkey";
ALTER TABLE "external_dispatch_documents" ADD CONSTRAINT "external_dispatch_documents_inbound_order_message_id_fkey" FOREIGN KEY ("inbound_order_message_id") REFERENCES "inbound_order_messages"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "external_dispatch_documents" DROP CONSTRAINT IF EXISTS "external_dispatch_documents_sales_order_id_fkey";
ALTER TABLE "external_dispatch_documents" ADD CONSTRAINT "external_dispatch_documents_sales_order_id_fkey" FOREIGN KEY ("sales_order_id") REFERENCES "sales_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;