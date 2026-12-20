-- PO mailroom: Partial Dispatched lane + outstanding reason tracking
ALTER TYPE "MailroomLane" ADD VALUE IF NOT EXISTS 'PARTIAL_DISPATCHED';

CREATE TYPE "MailroomPartialReasonCategory" AS ENUM (
  'STOCK_UNAVAILABLE',
  'SUPPLIER_DELAY',
  'QUALITY_INSPECTION',
  'CUSTOMER_HOLD',
  'TRANSPORT_UNAVAILABLE',
  'DOCUMENTATION_PENDING',
  'PRICING_CLARIFICATION',
  'OTHER'
);

CREATE TABLE "sales_order_line_partial_holds" (
  "id" UUID NOT NULL,
  "company_id" UUID NOT NULL,
  "sales_order_line_id" UUID NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "partial_since_at" TIMESTAMPTZ NOT NULL,
  "cleared_at" TIMESTAMPTZ,
  "reason_category" "MailroomPartialReasonCategory" NOT NULL,
  "explanation" TEXT NOT NULL,
  "expected_resolution_at" DATE,
  "assigned_to" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ NOT NULL,

  CONSTRAINT "sales_order_line_partial_holds_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "mailroom_partial_reason_audits" (
  "id" UUID NOT NULL,
  "partial_hold_id" UUID NOT NULL,
  "sales_order_line_id" UUID NOT NULL,
  "previous_reason" "MailroomPartialReasonCategory",
  "new_reason" "MailroomPartialReasonCategory" NOT NULL,
  "previous_explanation" TEXT,
  "new_explanation" TEXT NOT NULL,
  "updated_by" UUID,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "mailroom_partial_reason_audits_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "sales_order_line_partial_holds_company_line_idx"
  ON "sales_order_line_partial_holds"("company_id", "sales_order_line_id");
CREATE INDEX "sales_order_line_partial_holds_active_idx"
  ON "sales_order_line_partial_holds"("company_id", "active");

ALTER TABLE "sales_order_line_partial_holds"
  ADD CONSTRAINT "sales_order_line_partial_holds_company_id_fkey"
  FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "sales_order_line_partial_holds"
  ADD CONSTRAINT "sales_order_line_partial_holds_sales_order_line_id_fkey"
  FOREIGN KEY ("sales_order_line_id") REFERENCES "sales_order_lines"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "mailroom_partial_reason_audits"
  ADD CONSTRAINT "mailroom_partial_reason_audits_partial_hold_id_fkey"
  FOREIGN KEY ("partial_hold_id") REFERENCES "sales_order_line_partial_holds"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "mailroom_partial_reason_audits"
  ADD CONSTRAINT "mailroom_partial_reason_audits_sales_order_line_id_fkey"
  FOREIGN KEY ("sales_order_line_id") REFERENCES "sales_order_lines"("id") ON DELETE CASCADE ON UPDATE CASCADE;