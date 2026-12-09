-- Inbound customer POs → draft Sales Orders (WhatsApp / email / upload)

ALTER TYPE "SalesOrderSource" ADD VALUE IF NOT EXISTS 'WHATSAPP';
ALTER TYPE "SalesOrderSource" ADD VALUE IF NOT EXISTS 'EMAIL';
ALTER TYPE "SalesOrderSource" ADD VALUE IF NOT EXISTS 'UPLOAD';

CREATE TYPE "InboundOrderChannel" AS ENUM ('WHATSAPP', 'EMAIL', 'UPLOAD');
CREATE TYPE "InboundOrderStatus" AS ENUM ('RECEIVED', 'EXTRACTING', 'NEEDS_REVIEW', 'ACCEPTED', 'REJECTED', 'FAILED');

ALTER TYPE "IntegrationProvider" ADD VALUE IF NOT EXISTS 'WHATSAPP_BRIDGE';
ALTER TYPE "IntegrationProvider" ADD VALUE IF NOT EXISTS 'EMAIL_INBOX';

CREATE TABLE "inbound_order_messages" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "channel" "InboundOrderChannel" NOT NULL,
    "external_id" TEXT NOT NULL,
    "from_address" TEXT,
    "from_phone" TEXT,
    "subject" TEXT,
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "raw_text" TEXT,
    "attachments" JSONB NOT NULL DEFAULT '[]',
    "status" "InboundOrderStatus" NOT NULL DEFAULT 'RECEIVED',
    "extract_json" JSONB,
    "error_notes" TEXT,
    "sales_order_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "inbound_order_messages_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "inbound_order_messages_company_id_channel_external_id_key" ON "inbound_order_messages"("company_id", "channel", "external_id");
CREATE INDEX "inbound_order_messages_company_id_status_idx" ON "inbound_order_messages"("company_id", "status");
CREATE INDEX "inbound_order_messages_company_id_received_at_idx" ON "inbound_order_messages"("company_id", "received_at");

ALTER TABLE "inbound_order_messages" ADD CONSTRAINT "inbound_order_messages_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "inbound_order_messages" ADD CONSTRAINT "inbound_order_messages_sales_order_id_fkey" FOREIGN KEY ("sales_order_id") REFERENCES "sales_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;
