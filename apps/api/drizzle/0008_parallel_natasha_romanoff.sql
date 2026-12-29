CREATE TABLE IF NOT EXISTS "wall_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"signup_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"price_cents" integer NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "wall_managers" (
	"signup_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wall_managers_signup_id_user_id_pk" PRIMARY KEY("signup_id","user_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "wall_units" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"item_id" uuid NOT NULL,
	"gift_id" uuid,
	"status" text DEFAULT 'available' NOT NULL,
	"held_by" uuid,
	"held_until" timestamp with time zone,
	"code" text,
	"claimed_at" timestamp with time zone,
	"redeemed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "gifts" ADD COLUMN "item_id" uuid;--> statement-breakpoint
ALTER TABLE "gifts" ADD COLUMN "item_name" text;--> statement-breakpoint
ALTER TABLE "gifts" ADD COLUMN "quantity" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "wall_items" ADD CONSTRAINT "wall_items_signup_id_signups_id_fk" FOREIGN KEY ("signup_id") REFERENCES "public"."signups"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "wall_managers" ADD CONSTRAINT "wall_managers_signup_id_signups_id_fk" FOREIGN KEY ("signup_id") REFERENCES "public"."signups"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "wall_managers" ADD CONSTRAINT "wall_managers_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "wall_units" ADD CONSTRAINT "wall_units_item_id_wall_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."wall_items"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "wall_units" ADD CONSTRAINT "wall_units_gift_id_gifts_id_fk" FOREIGN KEY ("gift_id") REFERENCES "public"."gifts"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "wall_units" ADD CONSTRAINT "wall_units_held_by_users_id_fk" FOREIGN KEY ("held_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "wall_items_signup_idx" ON "wall_items" USING btree ("signup_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "wall_units_item_status_idx" ON "wall_units" USING btree ("item_id","status");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "wall_units_held_by_idx" ON "wall_units" USING btree ("held_by");--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "gifts" ADD CONSTRAINT "gifts_item_id_wall_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."wall_items"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
