-- AlterTable
ALTER TABLE "material_usages" ADD COLUMN     "amount" DECIMAL(14,2),
ADD COLUMN     "rate" DECIMAL(12,2),
ADD COLUMN     "rate_source" TEXT;

-- CreateTable
CREATE TABLE "daily_report_labour_lines" (
    "id" UUID NOT NULL,
    "daily_report_id" UUID NOT NULL,
    "resource_id" UUID,
    "trade" TEXT NOT NULL,
    "workers_count" INTEGER NOT NULL,
    "hours" DECIMAL(5,2),
    "rate" DECIMAL(12,2),
    "amount" DECIMAL(14,2),
    "rate_source" TEXT,
    "task_id" UUID,
    "boq_item_id" UUID,
    "notes" TEXT,

    CONSTRAINT "daily_report_labour_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "daily_report_equipment_lines" (
    "id" UUID NOT NULL,
    "daily_report_id" UUID NOT NULL,
    "resource_id" UUID NOT NULL,
    "quantity" DECIMAL(10,2) NOT NULL,
    "fuel_litres" DECIMAL(10,2),
    "rate" DECIMAL(12,2),
    "amount" DECIMAL(14,2),
    "rate_source" TEXT,
    "task_id" UUID,
    "boq_item_id" UUID,
    "notes" TEXT,

    CONSTRAINT "daily_report_equipment_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "daily_report_labour_lines_daily_report_id_idx" ON "daily_report_labour_lines"("daily_report_id");

-- CreateIndex
CREATE INDEX "daily_report_equipment_lines_daily_report_id_idx" ON "daily_report_equipment_lines"("daily_report_id");

-- AddForeignKey
ALTER TABLE "daily_report_labour_lines" ADD CONSTRAINT "daily_report_labour_lines_daily_report_id_fkey" FOREIGN KEY ("daily_report_id") REFERENCES "daily_reports"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "daily_report_labour_lines" ADD CONSTRAINT "daily_report_labour_lines_resource_id_fkey" FOREIGN KEY ("resource_id") REFERENCES "resources"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "daily_report_labour_lines" ADD CONSTRAINT "daily_report_labour_lines_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "daily_report_labour_lines" ADD CONSTRAINT "daily_report_labour_lines_boq_item_id_fkey" FOREIGN KEY ("boq_item_id") REFERENCES "boq_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "daily_report_equipment_lines" ADD CONSTRAINT "daily_report_equipment_lines_daily_report_id_fkey" FOREIGN KEY ("daily_report_id") REFERENCES "daily_reports"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "daily_report_equipment_lines" ADD CONSTRAINT "daily_report_equipment_lines_resource_id_fkey" FOREIGN KEY ("resource_id") REFERENCES "resources"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "daily_report_equipment_lines" ADD CONSTRAINT "daily_report_equipment_lines_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "daily_report_equipment_lines" ADD CONSTRAINT "daily_report_equipment_lines_boq_item_id_fkey" FOREIGN KEY ("boq_item_id") REFERENCES "boq_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;
