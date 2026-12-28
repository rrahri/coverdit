ALTER TABLE "signups" ADD COLUMN "address" text;--> statement-breakpoint
ALTER TABLE "signups" ADD COLUMN "city" text;--> statement-breakpoint
ALTER TABLE "signups" ADD COLUMN "state" text;--> statement-breakpoint
ALTER TABLE "signups" ADD COLUMN "category" text;--> statement-breakpoint
ALTER TABLE "signups" ADD COLUMN "website" text;--> statement-breakpoint
ALTER TABLE "signups" ADD COLUMN "description" text;--> statement-breakpoint
ALTER TABLE "signups" ADD COLUMN "latitude" double precision;--> statement-breakpoint
ALTER TABLE "signups" ADD COLUMN "longitude" double precision;--> statement-breakpoint
ALTER TABLE "signups" ADD COLUMN "show_on_map" boolean DEFAULT true NOT NULL;