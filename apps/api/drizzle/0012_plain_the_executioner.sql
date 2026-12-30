CREATE TABLE IF NOT EXISTS "prefill_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"visitor_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "signups" ADD COLUMN "hours" text;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "prefill_requests_created_idx" ON "prefill_requests" USING btree ("created_at");