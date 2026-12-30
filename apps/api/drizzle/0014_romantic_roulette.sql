ALTER TABLE "wall_units" ADD COLUMN "held_by_guest" text;--> statement-breakpoint
ALTER TABLE "wall_units" ADD COLUMN "held_by_net" text;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "wall_units_held_by_guest_idx" ON "wall_units" USING btree ("held_by_guest");