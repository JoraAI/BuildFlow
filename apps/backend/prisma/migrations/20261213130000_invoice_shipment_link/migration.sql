-- Partial invoicing: link invoices to delivery challan / run; SO line on invoice lines.

ALTER TABLE "invoices" ADD COLUMN "delivery_challan_id" UUID;
ALTER TABLE "invoices" ADD COLUMN "delivery_run_id" UUID;

CREATE UNIQUE INDEX "invoices_delivery_challan_id_key" ON "invoices"("delivery_challan_id");
CREATE INDEX "invoices_delivery_run_id_idx" ON "invoices"("delivery_run_id");

ALTER TABLE "invoices" ADD CONSTRAINT "invoices_delivery_challan_id_fkey"
  FOREIGN KEY ("delivery_challan_id") REFERENCES "delivery_challans"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_delivery_run_id_fkey"
  FOREIGN KEY ("delivery_run_id") REFERENCES "delivery_runs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "invoice_line_items" ADD COLUMN "sales_order_line_id" UUID;
CREATE INDEX "invoice_line_items_sales_order_line_id_idx" ON "invoice_line_items"("sales_order_line_id");
ALTER TABLE "invoice_line_items" ADD CONSTRAINT "invoice_line_items_sales_order_line_id_fkey"
  FOREIGN KEY ("sales_order_line_id") REFERENCES "sales_order_lines"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Repair: partial ship but wrongly marked INVOICED → CONFIRMED or DELIVERED
UPDATE "sales_orders" so
SET status = CASE
  WHEN EXISTS (
    SELECT 1 FROM "sales_order_lines" sol
    WHERE sol.sales_order_id = so.id
      AND sol.delivered_qty + 0.0001 < sol.quantity
  ) THEN 'CONFIRMED'::"SalesOrderStatus"
  ELSE 'DELIVERED'::"SalesOrderStatus"
END
WHERE so.status = 'INVOICED'::"SalesOrderStatus"
  AND EXISTS (
    SELECT 1 FROM "sales_order_lines" sol
    WHERE sol.sales_order_id = so.id
      AND sol.delivered_qty + 0.0001 < sol.quantity
  );