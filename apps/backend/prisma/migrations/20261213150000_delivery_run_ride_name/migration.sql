-- Clerk-facing ride label (set once at create; not renamed on edit).
ALTER TABLE "delivery_runs" ADD COLUMN "ride_name" TEXT;

UPDATE "delivery_runs" SET "ride_name" = "run_number" WHERE "ride_name" IS NULL;

ALTER TABLE "delivery_runs" ALTER COLUMN "ride_name" SET NOT NULL;