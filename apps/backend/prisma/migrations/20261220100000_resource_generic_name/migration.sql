-- Optional display grouping (e.g. "Pipe SDR-11 (3 metre length)") for SKU variants.
ALTER TABLE "resources" ADD COLUMN IF NOT EXISTS "generic_name" VARCHAR(200);