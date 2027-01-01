ALTER TABLE "gift_applications" ADD COLUMN "batch_id" uuid;--> statement-breakpoint
ALTER TABLE "gift_applications" ADD COLUMN "signup_id" uuid;--> statement-breakpoint
ALTER TABLE "gifts" ADD COLUMN "city_assigned_by" text;--> statement-breakpoint
ALTER TABLE "wall_units" ADD COLUMN "pay_cents" integer;--> statement-breakpoint
ALTER TABLE "wall_units" ADD COLUMN "batch_id" uuid;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "gift_applications" ADD CONSTRAINT "gift_applications_signup_id_signups_id_fk" FOREIGN KEY ("signup_id") REFERENCES "public"."signups"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
