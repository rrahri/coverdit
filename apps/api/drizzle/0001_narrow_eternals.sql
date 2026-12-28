CREATE TABLE IF NOT EXISTS "signups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"email" text NOT NULL,
	"name" text,
	"organization_name" text,
	"organization_type" text,
	"phone" text,
	"postal_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "signups_kind_email_idx" ON "signups" USING btree ("kind","email");