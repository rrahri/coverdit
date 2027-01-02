CREATE TABLE IF NOT EXISTS "item_interest" (
	"item_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "item_interest_item_id_user_id_pk" PRIMARY KEY("item_id","user_id")
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "item_interest" ADD CONSTRAINT "item_interest_item_id_wall_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."wall_items"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "item_interest" ADD CONSTRAINT "item_interest_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
