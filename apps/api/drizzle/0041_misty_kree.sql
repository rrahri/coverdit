ALTER TABLE "business_suggestions" ADD COLUMN "address" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "business_suggestions" ADD COLUMN "invite_email" text;--> statement-breakpoint
ALTER TABLE "business_suggestions" ADD COLUMN "invite_sent_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "business_suggestions" ADD COLUMN "signup_id" uuid;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "business_suggestions" ADD CONSTRAINT "business_suggestions_signup_id_signups_id_fk" FOREIGN KEY ("signup_id") REFERENCES "public"."signups"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
