-- Allow multiple companies without GSTIN (NULL), instead of conflicting on ''.
-- Drop NOT NULL before clearing '' → NULL (UPDATE would fail while column is required).
ALTER TABLE "companies" ALTER COLUMN "gstin" DROP NOT NULL;

UPDATE "companies" SET "gstin" = NULL WHERE "gstin" = '';