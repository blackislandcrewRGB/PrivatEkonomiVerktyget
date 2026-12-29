-- The receipt a diesel price came with (null = typed in), so that only that
-- price goes when the receipt does. drizzle-kit leaves the ON DELETE out.
ALTER TABLE `fuel_prices` ADD `fill_id` integer REFERENCES fuel_fills(id) ON DELETE cascade;
