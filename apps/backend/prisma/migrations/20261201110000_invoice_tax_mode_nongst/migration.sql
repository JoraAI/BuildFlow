-- Invoice tax mode (GST vs Bill of Supply) + optional CGST/SGST rate overrides.
-- Auditor opt-in to include Non-GST invoices in packs.

CREATE TYPE "InvoiceTaxMode" AS ENUM ('GST', 'NON_GST');

ALTER TABLE "invoices"
  ADD COLUMN "tax_mode" "InvoiceTaxMode" NOT NULL DEFAULT 'GST',
  ADD COLUMN "cgst_rate" DECIMAL(5, 2),
  ADD COLUMN "sgst_rate" DECIMAL(5, 2);

CREATE INDEX "invoices_company_id_tax_mode_idx" ON "invoices"("company_id", "tax_mode");

ALTER TABLE "companies"
  ADD COLUMN "auditor_include_non_gst" BOOLEAN NOT NULL DEFAULT false;
