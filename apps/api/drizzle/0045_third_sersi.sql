ALTER TABLE "signups" ADD COLUMN "is_test" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "is_tester" boolean DEFAULT false NOT NULL;