-- Allow multiple companies without GSTIN (NULL), instead of conflicting on ''.
UPDATE "companies" SET "gstin" = NULL WHERE "gstin" = '';

ALTER TABLE "companies" ALTER COLUMN "gstin" DROP NOT NULL;