ALTER TABLE "wall_invites" ADD COLUMN "role" text DEFAULT 'admin' NOT NULL;--> statement-breakpoint
ALTER TABLE "wall_managers" ADD COLUMN "role" text DEFAULT 'admin' NOT NULL;