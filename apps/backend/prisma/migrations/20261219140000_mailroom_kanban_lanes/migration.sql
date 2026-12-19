-- Mailroom kanban lanes on sales order lines + dispatch proof linkage.

DO $$ BEGIN
  CREATE TYPE "MailroomLane" AS ENUM ('OPEN', 'PACKAGING', 'DISPATCHED');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

ALTER TABLE "sales_order_lines"
  ADD COLUMN IF NOT EXISTS "mailroom_lane" "MailroomLane" NOT NULL DEFAULT 'OPEN',
  ADD COLUMN IF NOT EXISTS "mailroom_open_at" TIMESTAMPTZ;

ALTER TABLE "external_dispatch_documents"
  ADD COLUMN IF NOT EXISTS "fleet_vehicle_id" UUID,
  ADD COLUMN IF NOT EXISTS "delivery_run_id" UUID,
  ADD COLUMN IF NOT EXISTS "dispatched_at" TIMESTAMPTZ;

ALTER TABLE "external_dispatch_documents" DROP CONSTRAINT IF EXISTS "external_dispatch_documents_fleet_vehicle_id_fkey";
ALTER TABLE "external_dispatch_documents"
  ADD CONSTRAINT "external_dispatch_documents_fleet_vehicle_id_fkey"
  FOREIGN KEY ("fleet_vehicle_id") REFERENCES "fleet_vehicles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "external_dispatch_documents" DROP CONSTRAINT IF EXISTS "external_dispatch_documents_delivery_run_id_fkey";
ALTER TABLE "external_dispatch_documents"
  ADD CONSTRAINT "external_dispatch_documents_delivery_run_id_fkey"
  FOREIGN KEY ("delivery_run_id") REFERENCES "delivery_runs"("id") ON DELETE SET NULL ON UPDATE CASCADE;