-- The processing fee now covers what the card company really takes: a percent
-- of the whole charge plus a fixed amount. Saved settings keep their own values,
-- so the new defaults alone would not reach them; this sets the usual US card
-- rate once. An admin can change both numbers again.
UPDATE "settings"
SET "value" = jsonb_set(
  jsonb_set("value", '{payments,feePercent}', '2.9'),
  '{payments,feeFixedCents}', '30'
)
WHERE "key" = 'app' AND "value" ? 'payments';
