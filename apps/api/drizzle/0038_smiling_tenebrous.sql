ALTER TABLE "users" ADD COLUMN "handle" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "handle_key" text;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_handle_key_unique" UNIQUE("handle_key");