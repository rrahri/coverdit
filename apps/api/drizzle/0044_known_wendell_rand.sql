ALTER TABLE "signups" ADD COLUMN "pickup_approval" text DEFAULT 'auto' NOT NULL;--> statement-breakpoint
ALTER TABLE "wall_units" ADD COLUMN "approval" text;--> statement-breakpoint
ALTER TABLE "wall_units" ADD COLUMN "approval_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "wall_units" ADD COLUMN "offer_pickup_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "wall_units" ADD COLUMN "offer_item_id" uuid;--> statement-breakpoint
ALTER TABLE "wall_units" ADD COLUMN "substitute_item_id" uuid;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "wall_units" ADD CONSTRAINT "wall_units_offer_item_id_wall_items_id_fk" FOREIGN KEY ("offer_item_id") REFERENCES "public"."wall_items"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "wall_units" ADD CONSTRAINT "wall_units_substitute_item_id_wall_items_id_fk" FOREIGN KEY ("substitute_item_id") REFERENCES "public"."wall_items"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
