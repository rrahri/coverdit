import {
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  stripeCustomerId: text("stripe_customer_id").unique(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// One row per Stripe event already handled, so webhook retries are ignored.
export const stripeEvents = pgTable("stripe_events", {
  id: text("id").primaryKey(),
  type: text("type").notNull(),
  receivedAt: timestamp("received_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// People and organizations who signed up on coverdit.org before accounts exist.
// One row per audience and email; signing up again changes nothing.
export const signups = pgTable(
  "signups",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: text("kind").notNull(), // "organization" | "donor" | "user"
    email: text("email").notNull(),
    name: text("name"),
    organizationName: text("organization_name"),
    organizationType: text("organization_type"),
    phone: text("phone"),
    postalCode: text("postal_code"),
    source: text("source"),
    // The logo as base64, with its MIME type. Small enough to keep in the row.
    logoData: text("logo_data"),
    logoType: text("logo_type"),
    // Set by hand once someone has looked at the sign-up. Only approved
    // organizations with a logo are shown on the website.
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [uniqueIndex("signups_kind_email_idx").on(t.kind, t.email)],
);
