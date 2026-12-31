CREATE TABLE IF NOT EXISTS "prospect_interest" (
	"prospect_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "prospect_interest_prospect_id_user_id_pk" PRIMARY KEY("prospect_id","user_id")
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "prospect_interest" ADD CONSTRAINT "prospect_interest_prospect_id_prospects_id_fk" FOREIGN KEY ("prospect_id") REFERENCES "public"."prospects"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "prospect_interest" ADD CONSTRAINT "prospect_interest_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
