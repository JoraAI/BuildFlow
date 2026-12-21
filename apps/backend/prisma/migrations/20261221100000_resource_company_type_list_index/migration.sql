-- Speed up paginated MATERIAL lists (company + type + soft delete filter).
CREATE INDEX IF NOT EXISTS "resources_company_id_type_is_deleted_idx"
ON "resources" ("company_id", "type", "is_deleted");