ALTER TABLE "gifts" ADD COLUMN "applied_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "gifts" ADD COLUMN "applied_by" text;--> statement-breakpoint
ALTER TABLE "gifts" ADD COLUMN "applied_note" text;