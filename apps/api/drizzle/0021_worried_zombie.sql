ALTER TABLE "gifts" ADD COLUMN "stripe_charge_id" text;--> statement-breakpoint
ALTER TABLE "signups" ADD COLUMN "stripe_account_id" text;--> statement-breakpoint
ALTER TABLE "signups" ADD COLUMN "stripe_payouts_ready" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "wall_units" ADD COLUMN "transfer_id" text;--> statement-breakpoint
ALTER TABLE "wall_units" ADD COLUMN "transfer_cents" integer;--> statement-breakpoint
ALTER TABLE "wall_units" ADD COLUMN "transferred_at" timestamp with time zone;