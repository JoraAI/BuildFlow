-- Multi-customer / multi-vehicle delivery runs

CREATE TYPE "DeliveryRunStatus" AS ENUM ('DRAFT', 'DISPATCHED', 'DELIVERED', 'CANCELLED');

CREATE TABLE "delivery_runs" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "run_number" TEXT NOT NULL,
    "status" "DeliveryRunStatus" NOT NULL DEFAULT 'DRAFT',
    "run_date" DATE NOT NULL,
    "notes" TEXT,
    "dispatched_at" TIMESTAMP(3),
    "delivered_at" TIMESTAMP(3),
    "created_by" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "delivery_runs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "delivery_runs_company_id_run_number_key" ON "delivery_runs"("company_id", "run_number");
CREATE INDEX "delivery_runs_company_id_status_idx" ON "delivery_runs"("company_id", "status");
CREATE INDEX "delivery_runs_company_id_run_date_idx" ON "delivery_runs"("company_id", "run_date");

ALTER TABLE "delivery_runs" ADD CONSTRAINT "delivery_runs_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "delivery_run_vehicles" (
    "id" UUID NOT NULL,
    "delivery_run_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "driver_name" TEXT,

    CONSTRAINT "delivery_run_vehicles_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "delivery_run_vehicles_delivery_run_id_code_key" ON "delivery_run_vehicles"("delivery_run_id", "code");
CREATE INDEX "delivery_run_vehicles_delivery_run_id_idx" ON "delivery_run_vehicles"("delivery_run_id");

ALTER TABLE "delivery_run_vehicles" ADD CONSTRAINT "delivery_run_vehicles_delivery_run_id_fkey" FOREIGN KEY ("delivery_run_id") REFERENCES "delivery_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "delivery_run_lines" (
    "id" UUID NOT NULL,
    "delivery_run_id" UUID NOT NULL,
    "vehicle_id" UUID NOT NULL,
    "sales_order_id" UUID NOT NULL,
    "sales_order_line_id" UUID NOT NULL,
    "customer_id" UUID,
    "customer_name" TEXT NOT NULL,
    "resource_id" UUID NOT NULL,
    "item_name" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "quantity" DECIMAL(12,3) NOT NULL,
    "rate" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "batch_code" TEXT,

    CONSTRAINT "delivery_run_lines_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "delivery_run_lines_delivery_run_id_idx" ON "delivery_run_lines"("delivery_run_id");
CREATE INDEX "delivery_run_lines_sales_order_id_idx" ON "delivery_run_lines"("sales_order_id");
CREATE INDEX "delivery_run_lines_sales_order_line_id_idx" ON "delivery_run_lines"("sales_order_line_id");

ALTER TABLE "delivery_run_lines" ADD CONSTRAINT "delivery_run_lines_delivery_run_id_fkey" FOREIGN KEY ("delivery_run_id") REFERENCES "delivery_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "delivery_run_lines" ADD CONSTRAINT "delivery_run_lines_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "delivery_run_vehicles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "delivery_challans" ADD COLUMN "delivery_run_id" UUID;
ALTER TABLE "delivery_challans" ADD COLUMN "delivery_run_vehicle_id" UUID;
CREATE INDEX "delivery_challans_delivery_run_id_idx" ON "delivery_challans"("delivery_run_id");
ALTER TABLE "delivery_challans" ADD CONSTRAINT "delivery_challans_delivery_run_id_fkey" FOREIGN KEY ("delivery_run_id") REFERENCES "delivery_runs"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "delivery_challans" ADD CONSTRAINT "delivery_challans_delivery_run_vehicle_id_fkey" FOREIGN KEY ("delivery_run_vehicle_id") REFERENCES "delivery_run_vehicles"("id") ON DELETE SET NULL ON UPDATE CASCADE;
