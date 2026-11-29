-- The chosen catalogue group includes the brand, even when it has no brand.
-- NULL identifies a manual or historical line and an empty string means unbranded.
ALTER TABLE requisition_items ADD COLUMN IF NOT EXISTS catalogue_brand text;
