ALTER TABLE "signups" ADD COLUMN "source" text;--> statement-breakpoint
ALTER TABLE "signups" ADD COLUMN "logo_data" text;--> statement-breakpoint
ALTER TABLE "signups" ADD COLUMN "logo_type" text;--> statement-breakpoint
ALTER TABLE "signups" ADD COLUMN "approved_at" timestamp with time zone;