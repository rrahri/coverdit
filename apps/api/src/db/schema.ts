import {
  type AnyPgColumn,
  boolean,
  doublePrecision,
  index,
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
  // The person's own choice: show their first name, last initial and initials
  // on their gifts in the feed. Off, only the business they covered at is told.
  showInFeed: boolean("show_in_feed").notNull().default(false),
  // Set by an admin: this person also sees the businesses marked as tests.
  isTester: boolean("is_tester").notNull().default(false),
  // Their picture: a photo or a short looping video in the MEDIA bucket. Each
  // upload gets a new key.
  avatarKey: text("avatar_key"),
  avatarType: text("avatar_type"),
  // The name the person chose to be shown by in public, as they typed it, and
  // the same in lower case, which is what has to be theirs alone.
  handle: text("handle"),
  handleKey: text("handle_key").unique(),
  // What the person said they are here for: "need" or "give". It decides
  // which side of the app they see, and they can change it. Null until asked.
  intent: text("intent"),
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

// A link, sent by email, that lets the holder of the address choose a new
// password. Only a hash of it is kept, and it works once.
export const passwordResets = pgTable(
  "password_resets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("password_resets_token_idx").on(t.tokenHash),
    index("password_resets_user_idx").on(t.userId),
  ],
);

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

// Where to send a person's notifications: one row for each phone that turned them
// on. Expo hands the phone this address; it is not a sign-in and unlocks nothing.
export const pushTokens = pgTable(
  "push_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    token: text("token").notNull().unique(),
    platform: text("platform").notNull(), // "ios" | "android"
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("push_tokens_user_idx").on(t.userId)],
);

// Money given through the app. Deleting an account keeps the row for the books but
// removes the link to the person.
export const gifts = pgTable("gifts", {
  id: uuid("id").primaryKey().defaultRandom(),
  // Chosen by the app once per attempt, so a retry finds the same gift.
  requestId: uuid("request_id").notNull().unique(),
  userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
  giftCents: integer("gift_cents").notNull(),
  tipCents: integer("tip_cents").notNull(),
  // The processing fee the giver paid on top.
  feeCents: integer("fee_cents").notNull().default(0),
  // Set when the gift covers items on a wall. The name is kept for the receipt in
  // case the item is later renamed or removed.
  itemId: uuid("item_id").references((): AnyPgColumn => wallItems.id, {
    onDelete: "set null",
  }),
  itemName: text("item_name"),
  quantity: integer("quantity").notNull().default(1),
  // For a gift not tied to an item: the city the giver chose to help someone
  // in. Both null means anywhere.
  city: text("city"),
  state: text("state"),
  status: text("status").notNull().default("pending"), // "pending" | "paid" | "refunded"
  stripePaymentIntentId: text("stripe_payment_intent_id").unique(),
  // The charge that paid for it, which a business's payout is drawn from.
  stripeChargeId: text("stripe_charge_id"),
  // Set when an admin, not the giver, pointed a gift with no city at one.
  cityAssignedBy: text("city_assigned_by"),
  paidAt: timestamp("paid_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// Each time an admin uses some or all of a gift of money to help someone. A
// gift can be split across several of these; together they never come to more
// than the gift. The note says what it went to and never names who received it.
export const giftApplications = pgTable(
  "gift_applications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    giftId: uuid("gift_id")
      .notNull()
      .references(() => gifts.id, { onDelete: "cascade" }),
    cents: integer("cents").notNull(),
    // "person": it helped someone. "coverdit": kept to help run Coverdit,
    // which only a gift with no city may be.
    // "business": it covered items at a business, which are on its wall.
    purpose: text("purpose").notNull().default("person"),
    note: text("note"),
    // For "business": the rows made together, and where the items went.
    batchId: uuid("batch_id"),
    signupId: uuid("signup_id").references((): AnyPgColumn => signups.id, {
      onDelete: "set null",
    }),
    appliedBy: text("applied_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("gift_applications_gift_idx").on(table.giftId)],
);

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
    // The kind of place as the business typed it, when it chose "Something else".
    categoryOther: text("category_other"),
    website: text("website"),
    // When people can come, as the business wrote it.
    hours: text("hours"),
    // When the business hands covered items over (`PickupSchema`). Null is any
    // time it is open.
    pickup: jsonb("pickup"),
    // "manual" when the business confirms each pickup itself.
    pickupApproval: text("pickup_approval").notNull().default("auto"),
    description: text("description"),
    latitude: doublePrecision("latitude"),
    longitude: doublePrecision("longitude"),
    showOnMap: boolean("show_on_map").notNull().default(true),
    // Set by an admin: a business made for trying things out. Only testers
    // see it, and it stays out of the feed, the city lists and invitations.
    isTest: boolean("is_test").notNull().default(false),
    // The logo as base64, with its MIME type. Small enough to keep in the row.
    logoData: text("logo_data"),
    logoType: text("logo_type"),
    // A logo sent from the app is a file in the MEDIA bucket instead, and this is
    // its name there. Only one of logo_data and logo_key is set.
    logoKey: text("logo_key"),
    // What the business calls this location, like "Store 12", for a business
    // with more than one. Shown on a ticket so staff know it is theirs.
    storeNumber: text("store_number"),
    // Set by hand once someone has looked at the sign-up. Only approved
    // organizations with a logo are shown on the website.
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    // Set by an admin to put the sign-up away without deleting it. A hidden
    // organization is off the home page and the map whatever else is set.
    hiddenAt: timestamp("hidden_at", { withTimezone: true }),
    // The business's own Stripe account, where it is paid, and whether Stripe has
    // finished checking it and will send money to its bank.
    stripeAccountId: text("stripe_account_id"),
    stripePayoutsReady: boolean("stripe_payouts_ready")
      .notNull()
      .default(false),
    // How many times the business has disconnected its payout account. Part of
    // the key a new Stripe account is made with, so connecting again makes a
    // new account and never hands back the one that was disconnected.
    stripeAccountResets: integer("stripe_account_resets").notNull().default(0),
    // The app account that was signed in when a business sent this sign-up. Set
    // only when the row is first made, never by signing up again, so nobody can
    // attach themselves to someone else's sign-up. Approving it makes this account
    // a manager of the wall.
    createdByUserId: uuid("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [uniqueIndex("signups_kind_email_idx").on(t.kind, t.email)],
);

// One row each time the sign-up form reads a business's website, so one visitor
// and the whole site can be kept within limits. The visitor is a hash, never an
// address. Rows older than a couple of days are deleted as new ones arrive.
export const prefillRequests = pgTable(
  "prefill_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    visitorHash: text("visitor_hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("prefill_requests_created_idx").on(t.createdAt)],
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

// One kind of thing a business offers on its wall. A price of 0 is something the
// business gives for free. Removing an item sets archivedAt; the row stays for the
// gifts and units that point at it.
export const wallItems = pgTable(
  "wall_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    signupId: uuid("signup_id")
      .notNull()
      .references(() => signups.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    priceCents: integer("price_cents").notNull(),
    // A photo or short video of the item: its key in the MEDIA bucket and its MIME
    // type. Each upload gets a new key, so an address never shows a different file.
    mediaKey: text("media_key"),
    mediaType: text("media_type"),
    // The most that givers may cover in one day; null for no limit.
    coverLimitPerDay: integer("cover_limit_per_day"),
    // False while the business has paused it: givers cannot cover more.
    active: boolean("active").notNull().default(true),
    // True for an item an admin set up for the business, until the business
    // saves it with its own price. It has no price yet, which is not "free".
    pricePending: boolean("price_pending").notNull().default(false),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("wall_items_signup_idx").on(t.signupId)],
);

// One covered item waiting on a wall. A giver's paid gift makes one per item bought
// (giftId set); a business putting up its own stock makes them with no gift.
// "held" with heldUntil in the past counts as available again; nothing sweeps it.
export const wallUnits = pgTable(
  "wall_units",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    itemId: uuid("item_id")
      .notNull()
      .references(() => wallItems.id, { onDelete: "cascade" }),
    giftId: uuid("gift_id").references(() => gifts.id, {
      onDelete: "set null",
    }),
    status: text("status").notNull().default("available"), // "available" | "held" | "redeemed" | "void"
    heldBy: uuid("held_by").references(() => users.id, {
      onDelete: "set null",
    }),
    heldUntil: timestamp("held_until", { withTimezone: true }),
    // Set instead of heldBy when someone claims without an account: a hash of the
    // value their phone or browser keeps, and a hash of their internet address.
    heldByGuest: text("held_by_guest"),
    heldByNet: text("held_by_net"),
    // Shown on the person's phone and typed in by the business. Not a secret worth
    // hashing: it is useless once redeemed or expired.
    code: text("code"),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    // When the person said they will collect it, so the business can plan.
    pickupAt: timestamp("pickup_at", { withTimezone: true }),
    redeemedAt: timestamp("redeemed_at", { withTimezone: true }),
    // Set once the business has been paid for handing this one over: Stripe's
    // name for the transfer, and how much it was.
    transferId: text("transfer_id"),
    transferCents: integer("transfer_cents"),
    transferredAt: timestamp("transferred_at", { withTimezone: true }),
    // With a business that confirms each pickup itself: "pending" from the
    // claim until it answers, "approved", or "offer" while a change it
    // suggested waits for the person. Null is confirmed.
    approval: text("approval"),
    approvalAt: timestamp("approval_at", { withTimezone: true }),
    offerPickupAt: timestamp("offer_pickup_at", { withTimezone: true }),
    offerItemId: uuid("offer_item_id").references(() => wallItems.id, {
      onDelete: "set null",
    }),
    // The item the person agreed to take in place of the one they claimed.
    substituteItemId: uuid("substitute_item_id").references(
      () => wallItems.id,
      { onDelete: "set null" },
    ),
    // Set when an admin covered this one from gifts of money: what the
    // business is paid for it, and the batch it was put up in.
    payCents: integer("pay_cents"),
    batchId: uuid("batch_id"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("wall_units_item_status_idx").on(t.itemId, t.status),
    index("wall_units_held_by_idx").on(t.heldBy),
    index("wall_units_held_by_guest_idx").on(t.heldByGuest),
  ],
);

// A thank-you from whoever picked an item up, to the business or to the giver
// who covered it: one of a short list of ready-made messages, never typed
// words, and never a name. One to each for each item.
export const thanks = pgTable(
  "thanks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    unitId: uuid("unit_id")
      .notNull()
      .references(() => wallUnits.id, { onDelete: "cascade" }),
    recipient: text("recipient").notNull(), // "business" | "giver"
    message: text("message").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [uniqueIndex("thanks_unit_recipient_idx").on(t.unitId, t.recipient)],
);

// Someone invited to manage a business's wall who had no app account yet. They
// prove themselves with a one-time code, of which only a hash is kept.
export const wallInvites = pgTable(
  "wall_invites",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    signupId: uuid("signup_id")
      .notNull()
      .references(() => signups.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    codeHash: text("code_hash").notNull(),
    // What the person will be at the business once they use the code.
    role: text("role").notNull().default("admin"), // "admin" | "employee"
    failedAttempts: integer("failed_attempts").notNull().default(0),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("wall_invites_signup_email_idx").on(t.signupId, t.email),
    index("wall_invites_email_idx").on(t.email),
  ],
);

// App accounts an admin has allowed to manage a business's wall.
export const wallManagers = pgTable(
  "wall_managers",
  {
    signupId: uuid("signup_id")
      .notNull()
      .references(() => signups.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // An admin runs the business; an employee works the counter. Everyone who
    // managed a wall before roles existed is an admin.
    role: text("role").notNull().default("admin"), // "admin" | "employee"
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.signupId, t.userId] })],
);

// A business an admin wants to invite on to Coverdit. Not an account and not a
// sign-up: only what the admin typed. The address is kept in lower case.
export const prospects = pgTable("prospects", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationName: text("organization_name").notNull(),
  email: text("email").notNull().unique(),
  website: text("website").notNull().default(""),
  // What neighbors would cover there, in the admin's words.
  items: text("items").notNull(),
  phone: text("phone").notNull().default(""),
  contactName: text("contact_name").notNull().default(""),
  // The business's logo, uploaded by an admin: a file in the MEDIA bucket. It is
  // shown beside Coverdit's at the top of the invitation.
  logoKey: text("logo_key"),
  logoType: text("logo_type"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// A business a signed-in person told us about, for an admin to look at. Until an
// admin makes it a prospect (`prospect_id`) or dismisses it, nothing a person
// typed here is shown to anyone else. The person stays as the referrer.
export const businessSuggestions = pgTable(
  "business_suggestions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    businessName: text("business_name").notNull(),
    website: text("website").notNull().default(""),
    // Anything the person knows: an email, a phone number, who to ask for.
    contact: text("contact").notNull().default(""),
    note: text("note").notNull().default(""),
    // Where the business is, as the person typed it.
    address: text("address").notNull().default(""),
    // The address someone at the business gave to be sent the sign-up link,
    // and when it was sent. One such email for a suggestion.
    inviteEmail: text("invite_email"),
    inviteSentAt: timestamp("invite_sent_at", { withTimezone: true }),
    // The sign-up that came from this suggestion's link, when one has.
    signupId: uuid("signup_id").references(() => signups.id, {
      onDelete: "set null",
    }),
    prospectId: uuid("prospect_id").references(() => prospects.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("business_suggestions_user_idx").on(table.userId)],
);

// One invitation that was sent, to a prospect or to a business that signed up
// and is not approved yet. Kept after either is deleted, so the count of emails
// to an address is never lost. Only a hash of the unsubscribe link's value is kept.
export const outreachSends = pgTable(
  "outreach_sends",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: text("email").notNull(),
    flavor: text("flavor").notNull(), // "not_started" | "applied"
    tokenHash: text("token_hash").notNull().unique(),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("outreach_sends_email_idx").on(table.email)],
);

// Addresses that asked not to be invited again. Checked before every send, and
// never removed by deleting a prospect.
export const outreachOptOuts = pgTable("outreach_opt_outs", {
  email: text("email").primaryKey(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// A neighbor saying, in the app, that they would cover something at a business
// that is not on Coverdit yet. One for each person and prospect; it goes when
// either does. The invitation's count of givers is a count of these.
// A signed-in neighbor saying they would cover an item that has no price yet,
// one row for each person and item. It moves no money; it is what the business
// is told when it is asked to set the price.
export const itemInterest = pgTable(
  "item_interest",
  {
    itemId: uuid("item_id")
      .notNull()
      .references(() => wallItems.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.itemId, table.userId] })],
);

// The same from a phone or browser with no account: one row for each guest
// and item. Only a hash of the value the guest sends is kept.
export const itemInterestGuests = pgTable(
  "item_interest_guests",
  {
    itemId: uuid("item_id")
      .notNull()
      .references(() => wallItems.id, { onDelete: "cascade" }),
    guest: text("guest").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.itemId, table.guest] })],
);

export const prospectInterest = pgTable(
  "prospect_interest",
  {
    prospectId: uuid("prospect_id")
      .notNull()
      .references(() => prospects.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.prospectId, table.userId] })],
);
