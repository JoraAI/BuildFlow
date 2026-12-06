-- Scheduled deliveries: calendar / dashboard look up sales orders by delivery date.
CREATE INDEX IF NOT EXISTS "sales_orders_company_id_expected_delivery_idx"
  ON "sales_orders"("company_id", "expected_delivery");
