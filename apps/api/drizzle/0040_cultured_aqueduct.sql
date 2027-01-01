CREATE TABLE IF NOT EXISTS "thanks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"unit_id" uuid NOT NULL,
	"recipient" text NOT NULL,
	"message" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "wall_units" ADD COLUMN "pickup_at" timestamp with time zone;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "thanks" ADD CONSTRAINT "thanks_unit_id_wall_units_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."wall_units"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "thanks_unit_recipient_idx" ON "thanks" USING btree ("unit_id","recipient");