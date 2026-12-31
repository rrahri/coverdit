-- Givers always cover the processing fee, the extra to help run Coverdit starts
-- at 5%, and 1% joins its choices. Saved settings keep their own values, so the
-- new defaults alone would not reach them. An admin can change these again.
UPDATE "settings"
SET "value" = jsonb_set(
  jsonb_set(
    jsonb_set("value", '{payments,feeOptional}', 'false'),
    '{payments,defaultTipPercent}', '5'
  ),
  '{payments,tipPercents}', '[0, 1, 5, 10, 15]'
)
WHERE "key" = 'app' AND "value" ? 'payments';
