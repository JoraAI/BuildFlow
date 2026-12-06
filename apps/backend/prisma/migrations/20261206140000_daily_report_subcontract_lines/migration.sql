-- CreateTable
CREATE TABLE "daily_report_subcontract_lines" (
    "id" UUID NOT NULL,
    "daily_report_id" UUID NOT NULL,
    "work_order_id" UUID NOT NULL,
    "work_order_line_id" UUID,
    "description" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "quantity" DECIMAL(12,3) NOT NULL,
    "notes" TEXT,

    CONSTRAINT "daily_report_subcontract_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "daily_report_subcontract_lines_daily_report_id_idx" ON "daily_report_subcontract_lines"("daily_report_id");

-- CreateIndex
CREATE INDEX "daily_report_subcontract_lines_work_order_id_idx" ON "daily_report_subcontract_lines"("work_order_id");

-- CreateIndex
CREATE INDEX "daily_report_subcontract_lines_work_order_line_id_idx" ON "daily_report_subcontract_lines"("work_order_line_id");

-- AddForeignKey
ALTER TABLE "daily_report_subcontract_lines" ADD CONSTRAINT "daily_report_subcontract_lines_daily_report_id_fkey" FOREIGN KEY ("daily_report_id") REFERENCES "daily_reports"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "daily_report_subcontract_lines" ADD CONSTRAINT "daily_report_subcontract_lines_work_order_id_fkey" FOREIGN KEY ("work_order_id") REFERENCES "subcontract_work_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "daily_report_subcontract_lines" ADD CONSTRAINT "daily_report_subcontract_lines_work_order_line_id_fkey" FOREIGN KEY ("work_order_line_id") REFERENCES "subcontract_work_order_lines"("id") ON DELETE SET NULL ON UPDATE CASCADE;
