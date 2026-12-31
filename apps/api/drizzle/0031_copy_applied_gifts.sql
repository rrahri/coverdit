-- A gift an admin already marked as applied becomes one use of the whole gift,
-- so nothing marked before splitting existed is lost.
INSERT INTO "gift_applications" ("gift_id", "cents", "note", "applied_by", "created_at")
SELECT "id", "gift_cents", "applied_note", coalesce("applied_by", 'an admin'), "applied_at"
FROM "gifts"
WHERE "applied_at" IS NOT NULL;
