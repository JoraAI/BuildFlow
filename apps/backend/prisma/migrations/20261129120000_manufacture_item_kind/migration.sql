-- Manufacturer vertical: finished product vs material on catalog items.

CREATE TYPE "ManufactureItemKind" AS ENUM ('FINISHED', 'MATERIAL');

ALTER TABLE "resources"
  ADD COLUMN "manufacture_item_kind" "ManufactureItemKind";

CREATE INDEX "resources_company_id_manufacture_item_kind_idx"
  ON "resources"("company_id", "manufacture_item_kind");

-- Backfill manufacturer companies only.
-- 1) Category mentions finished
-- 2) Recipe output resources
-- 3) Common finished-goods category patterns (cups/kulfis/pops/containers/pots/bulks), excluding packaging/raw
-- 4) Else MATERIAL for manufacturer tenants; leave NULL for everyone else

UPDATE resources r
SET manufacture_item_kind = 'FINISHED'
FROM companies c
WHERE r.company_id = c.id
  AND c.inventory_vertical = 'MANUFACTURER'
  AND r.is_deleted = false
  AND r.category ~* 'finished';

UPDATE resources r
SET manufacture_item_kind = 'FINISHED'
FROM companies c
WHERE r.company_id = c.id
  AND c.inventory_vertical = 'MANUFACTURER'
  AND r.is_deleted = false
  AND r.manufacture_item_kind IS NULL
  AND EXISTS (
    SELECT 1 FROM recipes rec
    WHERE rec.company_id = r.company_id
      AND rec.output_resource_id = r.id
  );

UPDATE resources r
SET manufacture_item_kind = 'FINISHED'
FROM companies c
WHERE r.company_id = c.id
  AND c.inventory_vertical = 'MANUFACTURER'
  AND r.is_deleted = false
  AND r.manufacture_item_kind IS NULL
  AND r.category ~* '(pop|kulfi|cup|container|pot|bulk|scoop|finished)'
  AND r.category !~* '(cardboard|foil|raw|flavour|flavor|pulp|colour|color|compound|packaging|dry fruit|nut|stabilizer|milk|sauce|crush|syrup)';

UPDATE resources r
SET manufacture_item_kind = 'MATERIAL'
FROM companies c
WHERE r.company_id = c.id
  AND c.inventory_vertical = 'MANUFACTURER'
  AND r.is_deleted = false
  AND r.manufacture_item_kind IS NULL;
