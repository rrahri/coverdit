import {
  boolean,
  doublePrecision,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  name: text("name"),
  stripeCustomerId: text("stripe_customer_id").unique(),
  // Set by an admin to put the account away without deleting it. The person cannot
  // sign in or use a session while it is set.
  hiddenAt: timestamp("hidden_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// How someone signs in. The subject is the provider's own id for the person, which
// stays the same when their email changes.
export const userIdentities = pgTable(
  "user_identities",
  {
    provider: text("provider").notNull(), // "apple" | "google"
    subject: text("subject").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.provider, t.subject] })],
);

// A password for signing in with an email. Nobody has checked that the person owns
// the mailbox, so routes/auth.ts removes it when Apple or Google later vouches for
// the same address.
export const userPasswords = pgTable("user_passwords", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  passwordHash: text("password_hash").notNull(),
  passwordSalt: text("password_salt").notNull(),
  failedAttempts: integer("failed_attempts").notNull().default(0),
  lockedUntil: timestamp("locked_until", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// Signed-in phones. Only a hash of the token is stored, as for adminSessions.
export const userSessions = pgTable("user_sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// Money given through the app. Deleting an account keeps the row for the books but
// removes the link to the person.
export const gifts = pgTable("gifts", {
  id: uuid("id").primaryKey().defaultRandom(),
  // Chosen by the app once per attempt, so a retry finds the same gift.
  requestId: uuid("request_id").notNull().unique(),
  userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
  giftCents: integer("gift_cents").notNull(),
  tipCents: integer("tip_cents").notNull(),
  status: text("status").notNull().default("pending"), // "pending" | "paid" | "refunded"
  stripePaymentIntentId: text("stripe_payment_intent_id").unique(),
  paidAt: timestamp("paid_at", { withTimezone: true }),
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
    // Where the business is, for the partner map. The pin comes from looking the
    // address up when the business signs up; an admin can move it.
    address: text("address"),
    city: text("city"),
    state: text("state"),
    category: text("category"),
    website: text("website"),
    description: text("description"),
    latitude: doublePrecision("latitude"),
    longitude: doublePrecision("longitude"),
    showOnMap: boolean("show_on_map").notNull().default(true),
    // The logo as base64, with its MIME type. Small enough to keep in the row.
    logoData: text("logo_data"),
    logoType: text("logo_type"),
    // Set by hand once someone has looked at the sign-up. Only approved
    // organizations with a logo are shown on the website.
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    // Set by an admin to put the sign-up away without deleting it. A hidden
    // organization is off the home page and the map whatever else is set.
    hiddenAt: timestamp("hidden_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [uniqueIndex("signups_kind_email_idx").on(t.kind, t.email)],
);

// People allowed into the admin portal. An email can only be added here if it is
// on the ADMIN_EMAILS list when the account is set up.
export const admins = pgTable("admins", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  // PBKDF2-SHA256 of the password, and its salt, both base64.
  passwordHash: text("password_hash").notNull(),
  passwordSalt: text("password_salt").notNull(),
  failedAttempts: integer("failed_attempts").notNull().default(0),
  lockedUntil: timestamp("locked_until", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// Signed-in admin browsers. Only a hash of the cookie value is stored, so reading
// this table does not let anyone sign in.
export const adminSessions = pgTable("admin_sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  adminId: uuid("admin_id")
    .notNull()
    .references(() => admins.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// What admins did, and when. Rows are only ever added.
export const auditLog = pgTable("audit_log", {
  id: uuid("id").primaryKey().defaultRandom(),
  adminEmail: text("admin_email").notNull(),
  action: text("action").notNull(),
  target: text("target"),
  detail: text("detail"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// Things an admin can change without a release. One row per key.
export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedBy: text("updated_by"),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});
