CREATE TABLE IF NOT EXISTS "item_interest_guests" (
	"item_id" uuid NOT NULL,
	"guest" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "item_interest_guests_item_id_guest_pk" PRIMARY KEY("item_id","guest")
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "item_interest_guests" ADD CONSTRAINT "item_interest_guests_item_id_wall_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."wall_items"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
