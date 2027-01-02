import {
  type AdminBusinessMoney,
  type AdminGiftsResponse,
  AdminLoginSchema,
  AdminMapUpdateSchema,
  AdminSetupSchema,
  type AdminSignup,
  type AdminUser,
  AppSettingsSchema,
  ApplyAreaRequestSchema,
  ApplyGiftRequestSchema,
  type AuditEntry,
  type GiftPurpose,
  LogoTypeSchema,
  OnboardingEmailInputSchema,
  SignupEmailInputSchema,
  SiteSettingsSchema,
  TestMarkSchema,
  type WallManager,
  WallManagerInputSchema,
  WallManagerRoleInputSchema,
  areaText,
} from "@coverdit/shared";
import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  ne,
  sql,
} from "drizzle-orm";
import { Hono } from "hono";
import { getDb } from "../db/client";
import {
  admins,
  auditLog,
  giftApplications,
  gifts,
  settings,
  signups,
  userIdentities,
  userPasswords,
  userSessions,
  users,
  wallInvites,
  wallItems,
  wallManagers,
  wallUnits,
} from "../db/schema";
import {
  type AdminEnv,
  allowedAdminEmails,
  endSession,
  recordAudit,
  requireAdmin,
  sameOriginOnly,
  startSession,
} from "../lib/adminAuth";
import { avatarOf } from "../lib/avatar";
import { sendEmail } from "../lib/email";
import { businessApproved } from "../lib/emails/businessApproved";
import { signupConfirmation } from "../lib/emails/signupConfirmation";
import { geocode } from "../lib/geocode";
import { createInvite, invitesOf } from "../lib/invites";
import { logger } from "../lib/logger";
import { logoBytes, logoHeaders } from "../lib/logo";
import { hashPassword, sameText, verifyPassword } from "../lib/passwords";
import { roleFrom } from "../lib/persona";
import { giftsAdmin, takeBackBatch } from "./adminGifts";
import { itemsAdmin } from "./adminItems";
import { APP_SETTINGS_KEY, readAppSettings } from "./appConfig";
import { brandAdmin } from "./brand";
import { forgetFile, looksLike } from "./business";
import { outreachAdmin } from "./outreach";
import { SITE_SETTINGS_KEY, readSiteSettings } from "./siteSettings";
import { forgetTeamMedia, teamAdmin } from "./teamMedia";

const MAX_FAILED_ATTEMPTS = 5;
const LOCK_MINUTES = 15;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const admin = new Hono<AdminEnv>();

admin.use("*", sameOriginOnly);
admin.use("*", async (c, next) => {
  await next();
  c.header("Cache-Control", "no-store");
});
// Prospects and the invitations sent to them.
// Gifts of money not tied to one place, by the city the giver chose. Only ones
// Stripe has confirmed; one that was started and never paid is not a gift.
// A gift that covered an item keeps the item's name even after the item is
// deleted, so the name is what tells the two kinds apart.
const generalGift = and(isNull(gifts.itemId), isNull(gifts.itemName));
const moneyText = (cents: number) => `$${(cents / 100).toFixed(2)}`;
const purposeText = (purpose: GiftPurpose) =>
  purpose === "coverdit" ? ", kept to help run Coverdit" : "";

admin.get("/gifts", requireAdmin, async (c) => {
  const db = getDb(c.env.DATABASE_URL);
  const general = and(generalGift, ne(gifts.status, "pending"));
  const [sums, rows, uses, extras] = await Promise.all([
    db
      .select({
        city: gifts.city,
        state: gifts.state,
        count: sql<number>`count(*)::int`,
        giftCents: sql<number>`coalesce(sum(${gifts.giftCents}), 0)::int`,
      })
      .from(gifts)
      .where(and(general, eq(gifts.status, "paid")))
      .groupBy(gifts.city, gifts.state),
    db
      .select({
        id: gifts.id,
        city: gifts.city,
        state: gifts.state,
        giftCents: gifts.giftCents,
        tipCents: gifts.tipCents,
        feeCents: gifts.feeCents,
        status: gifts.status,
        paidAt: gifts.paidAt,
        createdAt: gifts.createdAt,
        giverEmail: users.email,
        giverName: users.name,
        cityAssignedBy: gifts.cityAssignedBy,
      })
      .from(gifts)
      .leftJoin(users, eq(users.id, gifts.userId))
      .where(general)
      .orderBy(desc(gifts.createdAt))
      .limit(500),
    db
      .select({
        id: giftApplications.id,
        giftId: giftApplications.giftId,
        cents: giftApplications.cents,
        purpose: giftApplications.purpose,
        note: giftApplications.note,
        appliedBy: giftApplications.appliedBy,
        createdAt: giftApplications.createdAt,
        city: gifts.city,
        state: gifts.state,
        status: gifts.status,
      })
      .from(giftApplications)
      .innerJoin(gifts, eq(gifts.id, giftApplications.giftId))
      .orderBy(asc(giftApplications.createdAt)),
    // The extra givers added on top, on a gift of any kind.
    db
      .select({
        count: sql<number>`count(*)::int`,
        cents: sql<number>`coalesce(sum(${gifts.tipCents}), 0)::int`,
      })
      .from(gifts)
      .where(and(eq(gifts.status, "paid"), gt(gifts.tipCents, 0))),
  ]);
  const areaOf = (row: { city: string | null; state: string | null }) =>
    row.city && row.state
      ? areaText({ city: row.city, state: row.state })
      : null;
  // What has been applied in each city, leaving out refunded gifts as the
  // sums of what was given do.
  const appliedIn = new Map<string | null, number>();
  const coverditIn = new Map<string | null, number>();
  const usesOf = new Map<
    string,
    AdminGiftsResponse["gifts"][number]["applications"]
  >();
  for (const use of uses) {
    if (use.status === "paid") {
      const area = areaOf(use);
      appliedIn.set(area, (appliedIn.get(area) ?? 0) + use.cents);
      if (use.purpose === "coverdit") {
        coverditIn.set(area, (coverditIn.get(area) ?? 0) + use.cents);
      }
    }
    const list = usesOf.get(use.giftId) ?? [];
    list.push({
      id: use.id,
      cents: use.cents,
      purpose:
        use.purpose === "coverdit" || use.purpose === "business"
          ? use.purpose
          : "person",
      note: use.note,
      appliedBy: use.appliedBy,
      appliedAt: use.createdAt.toISOString(),
    });
    usesOf.set(use.giftId, list);
  }
  const body: AdminGiftsResponse = {
    areas: sums
      .map((row) => ({
        area: areaOf(row),
        count: row.count,
        giftCents: row.giftCents,
        appliedCents: appliedIn.get(areaOf(row)) ?? 0,
        coverditCents: coverditIn.get(areaOf(row)) ?? 0,
      }))
      // Anywhere first, then the cities by name.
      .sort((a, b) =>
        a.area === null
          ? -1
          : b.area === null
            ? 1
            : a.area.localeCompare(b.area),
      ),
    gifts: rows.map((row) => {
      const applications = usesOf.get(row.id) ?? [];
      return {
        id: row.id,
        area: areaOf(row),
        giftCents: row.giftCents,
        tipCents: row.tipCents,
        feeCents: row.feeCents,
        status: row.status === "refunded" ? "refunded" : "paid",
        paidAt: (row.paidAt ?? row.createdAt).toISOString(),
        giverEmail: row.giverEmail,
        giverName: row.giverName,
        appliedCents: applications.reduce((sum, one) => sum + one.cents, 0),
        applications,
        cityAssigned: Boolean(row.cityAssignedBy),
      };
    }),
    extraCents: extras[0]?.cents ?? 0,
    extraCount: extras[0]?.count ?? 0,
  };
  return c.json(body);
});

const GIFT_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// Uses some or all of a gift to help someone. A gift can be split: each call
// applies part of it, and together they never come to more than the gift.
// Only a gift of money that is paid.
admin.post("/gifts/:id/apply", requireAdmin, async (c) => {
  const id = c.req.param("id");
  if (!GIFT_ID.test(id)) return c.json({ error: "not_found" }, 404);
  const parsed = ApplyGiftRequestSchema.safeParse(
    await c.req.json().catch(() => ({})),
  );
  if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
  const note = parsed.data.note || null;
  const db = getDb(c.env.DATABASE_URL);
  const { purpose } = parsed.data;
  const [gift] = await db
    .select({ giftCents: gifts.giftCents, city: gifts.city })
    .from(gifts)
    .where(and(eq(gifts.id, id), generalGift, eq(gifts.status, "paid")));
  if (!gift) return c.json({ error: "not_found" }, 404);
  // The giver was told a city gift goes to a person in that city.
  if (purpose === "coverdit" && gift.city) {
    return c.json({ error: "city_gift" }, 422);
  }
  const applied = async () => {
    const [row] = await db
      .select({
        cents: sql<number>`coalesce(sum(${giftApplications.cents}), 0)::int`,
      })
      .from(giftApplications)
      .where(eq(giftApplications.giftId, id));
    return row?.cents ?? 0;
  };
  const remainingCents = gift.giftCents - (await applied());
  const cents = parsed.data.cents ?? remainingCents;
  if (remainingCents <= 0 || cents > remainingCents) {
    return c.json(
      { error: "too_much", remainingCents: Math.max(0, remainingCents) },
      409,
    );
  }
  const [made] = await db
    .insert(giftApplications)
    .values({ giftId: id, cents, purpose, note, appliedBy: c.var.admin.email })
    .returning({ id: giftApplications.id });
  if (!made) return c.json({ error: "not_found" }, 404);
  // Two admins pressing at the same moment could each have seen the same
  // amount left. Whoever finds the gift over-applied takes their own back.
  const total = await applied();
  if (total > gift.giftCents) {
    await db.delete(giftApplications).where(eq(giftApplications.id, made.id));
    return c.json(
      {
        error: "too_much",
        remainingCents: Math.max(0, gift.giftCents - (total - cents)),
      },
      409,
    );
  }
  await recordAudit(
    c,
    c.var.admin.email,
    "gift_applied",
    id,
    `${moneyText(cents)} of ${moneyText(gift.giftCents)}${purposeText(purpose)}${note ? `: ${note}` : ""}`,
  );
  return c.json({ ok: true });
});

// Applies one amount from a city's gifts, or from the gifts with no city,
// drawing on the oldest gift first: first come, first served. Each gift it
// touches gets its own row, so each can be taken back on its own.
admin.post("/gifts/apply", requireAdmin, async (c) => {
  const parsed = ApplyAreaRequestSchema.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
  const { area, cents, purpose } = parsed.data;
  if (purpose === "coverdit" && area !== null) {
    return c.json({ error: "city_gift" }, 422);
  }
  const note = parsed.data.note || null;
  const db = getDb(c.env.DATABASE_URL);
  const paid = await db
    .select({
      id: gifts.id,
      city: gifts.city,
      state: gifts.state,
      giftCents: gifts.giftCents,
    })
    .from(gifts)
    .where(and(generalGift, eq(gifts.status, "paid")))
    .orderBy(asc(gifts.paidAt), asc(gifts.createdAt));
  const here = paid.filter(
    (row) =>
      (row.city && row.state
        ? areaText({ city: row.city, state: row.state })
        : null) === area,
  );
  if (here.length === 0) return c.json({ error: "not_found" }, 404);
  const ids = here.map((row) => row.id);
  const applied = async () =>
    new Map(
      (
        await db
          .select({
            giftId: giftApplications.giftId,
            cents: sql<number>`coalesce(sum(${giftApplications.cents}), 0)::int`,
          })
          .from(giftApplications)
          .where(inArray(giftApplications.giftId, ids))
          .groupBy(giftApplications.giftId)
      ).map((row) => [row.giftId, row.cents]),
    );
  const before = await applied();
  const leftIn = (row: { id: string; giftCents: number }) =>
    Math.max(0, row.giftCents - (before.get(row.id) ?? 0));
  const remainingCents = here.reduce((sum, row) => sum + leftIn(row), 0);
  if (cents > remainingCents) {
    return c.json({ error: "too_much", remainingCents }, 409);
  }
  const parts: { giftId: string; cents: number }[] = [];
  let still = cents;
  for (const row of here) {
    if (still === 0) break;
    const take = Math.min(still, leftIn(row));
    if (take > 0) parts.push({ giftId: row.id, cents: take });
    still -= take;
  }
  const made = await db
    .insert(giftApplications)
    .values(
      parts.map((part) => ({
        ...part,
        purpose,
        note,
        appliedBy: c.var.admin.email,
      })),
    )
    .returning({ id: giftApplications.id });
  // Two admins pressing at the same moment could each have counted the same
  // money. Whoever finds a gift over-applied takes their own amounts back.
  const after = await applied();
  if (here.some((row) => (after.get(row.id) ?? 0) > row.giftCents)) {
    await db.delete(giftApplications).where(
      inArray(
        giftApplications.id,
        made.map((row) => row.id),
      ),
    );
    return c.json({ error: "too_much", remainingCents: 0 }, 409);
  }
  await recordAudit(
    c,
    c.var.admin.email,
    "gifts_applied",
    area ?? "Anywhere",
    `${moneyText(cents)} from ${parts.length === 1 ? "1 gift" : `${parts.length} gifts`}${purposeText(purpose)}${note ? `: ${note}` : ""}`,
  );
  return c.json({ ok: true, gifts: parts.length });
});

// Takes one use of a gift back, for one recorded by mistake.
admin.delete("/gifts/:id/apply/:applicationId", requireAdmin, async (c) => {
  const id = c.req.param("id");
  const applicationId = c.req.param("applicationId");
  if (!GIFT_ID.test(id) || !GIFT_ID.test(applicationId)) {
    return c.json({ error: "not_found" }, 404);
  }
  // One that covered items at a business is taken back whole, items and all.
  const batch = await takeBackBatch(c.env.DATABASE_URL, applicationId);
  if (batch === "in_use") return c.json({ error: "in_use" }, 409);
  if (batch === "done") {
    await recordAudit(
      c,
      c.var.admin.email,
      "gift_unapplied",
      id,
      "Items taken off a wall",
    );
    return c.json({ ok: true });
  }
  const [done] = await getDb(c.env.DATABASE_URL)
    .delete(giftApplications)
    .where(
      and(
        eq(giftApplications.id, applicationId),
        eq(giftApplications.giftId, id),
      ),
    )
    .returning({ cents: giftApplications.cents });
  if (!done) return c.json({ error: "not_found" }, 404);
  await recordAudit(
    c,
    c.var.admin.email,
    "gift_unapplied",
    id,
    moneyText(done.cents),
  );
  return c.json({ ok: true });
});

admin.route("/", giftsAdmin);
admin.route("/", itemsAdmin);
admin.route("/", outreachAdmin);
admin.route("/", brandAdmin);
admin.route("/", teamAdmin);

// Sets a password for an email on the ADMIN_EMAILS list. Needs the setup code, and
// works once per email. Every refusal looks the same from outside.
admin.post("/setup", async (c) => {
  const parsed = AdminSetupSchema.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success) {
    return c.json(
      {
        error: "invalid_request",
        fields: [...new Set(parsed.error.issues.map((i) => String(i.path[0])))],
      },
      400,
    );
  }
  const { email, password, setupCode } = parsed.data;
  const code = c.env.ADMIN_SETUP_CODE ?? "";
  const allowed =
    code.length > 0 &&
    sameText(setupCode, code) &&
    allowedAdminEmails(c.env).includes(email);
  if (!allowed) {
    logger.warn("admin_setup_refused");
    return c.json({ error: "not_allowed" }, 403);
  }

  const { hash, salt } = await hashPassword(password);
  const [created] = await getDb(c.env.DATABASE_URL)
    .insert(admins)
    .values({ email, passwordHash: hash, passwordSalt: salt })
    .onConflictDoNothing()
    .returning({ id: admins.id });
  if (!created) return c.json({ error: "already_set_up" }, 409);

  await startSession(c, created.id);
  await recordAudit(c, email, "admin_account_created");
  return c.json({ email });
});

admin.post("/login", async (c) => {
  const parsed = AdminLoginSchema.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success) return c.json({ error: "invalid_credentials" }, 401);
  const { email, password } = parsed.data;
  const db = getDb(c.env.DATABASE_URL);

  const [row] = await db
    .select()
    .from(admins)
    .where(eq(admins.email, email))
    .limit(1);
  const usable =
    row &&
    allowedAdminEmails(c.env).includes(email) &&
    !(row.lockedUntil && row.lockedUntil > new Date());

  if (!row || !usable) {
    // Spend the same time as a real check, so timing does not show which emails exist.
    await hashPassword(password);
    return c.json({ error: "invalid_credentials" }, 401);
  }

  if (!(await verifyPassword(password, row.passwordHash, row.passwordSalt))) {
    const failed = row.failedAttempts + 1;
    const lock = failed >= MAX_FAILED_ATTEMPTS;
    await db
      .update(admins)
      .set({
        failedAttempts: lock ? 0 : failed,
        lockedUntil: lock ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null,
      })
      .where(eq(admins.id, row.id));
    if (lock) await recordAudit(c, email, "admin_locked_out");
    return c.json({ error: "invalid_credentials" }, 401);
  }

  await db
    .update(admins)
    .set({ failedAttempts: 0, lockedUntil: null })
    .where(eq(admins.id, row.id));
  await startSession(c, row.id);
  await recordAudit(c, email, "admin_signed_in");
  return c.json({ email });
});

admin.post("/logout", async (c) => {
  await endSession(c);
  return c.json({ ok: true });
});

admin.get("/me", requireAdmin, (c) => c.json({ email: c.var.admin.email }));

admin.get("/signups", requireAdmin, async (c) => {
  const rows = await getDb(c.env.DATABASE_URL)
    .select({
      id: signups.id,
      kind: signups.kind,
      email: signups.email,
      name: signups.name,
      organizationName: signups.organizationName,
      organizationType: signups.organizationType,
      phone: signups.phone,
      postalCode: signups.postalCode,
      source: signups.source,
      address: signups.address,
      city: signups.city,
      state: signups.state,
      category: signups.category,
      categoryOther: signups.categoryOther,
      website: signups.website,
      hours: signups.hours,
      description: signups.description,
      latitude: signups.latitude,
      longitude: signups.longitude,
      showOnMap: signups.showOnMap,
      hasLogo: sql<boolean>`${signups.logoType} is not null`,
      approvedAt: signups.approvedAt,
      hiddenAt: signups.hiddenAt,
      isTest: signups.isTest,
      createdAt: signups.createdAt,
      applicantEmail: users.email,
    })
    .from(signups)
    .leftJoin(users, eq(users.id, signups.createdByUserId))
    .orderBy(desc(signups.createdAt))
    .limit(500);

  const body: { signups: AdminSignup[] } = {
    signups: rows.map((row) => ({
      ...row,
      kind: row.kind as AdminSignup["kind"],
      approvedAt: row.approvedAt?.toISOString() ?? null,
      hiddenAt: row.hiddenAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
    })),
  };
  return c.json(body);
});

// One business's money: the gifts that covered items there, each item's
// hand-over and payout, what is still owed, and the gifts given for its city.
admin.get("/signups/:id/money", requireAdmin, async (c) => {
  const id = c.req.param("id");
  if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
  const db = getDb(c.env.DATABASE_URL);
  const [place] = await db
    .select({
      name: signups.organizationName,
      city: signups.city,
      state: signups.state,
      account: signups.stripeAccountId,
      ready: signups.stripePayoutsReady,
    })
    .from(signups)
    .where(and(eq(signups.id, id), eq(signups.kind, "organization")));
  if (!place) return c.json({ error: "not_found" }, 404);
  const paidOrBack = inArray(gifts.status, ["paid", "refunded"]);
  const hasCity = Boolean(place.city && place.state);
  const inCity = and(
    generalGift,
    eq(gifts.status, "paid"),
    sql`lower(${gifts.city}) = lower(${place.city ?? ""})`,
    sql`lower(${gifts.state}) = lower(${place.state ?? ""})`,
  );
  const [rows, units, cityGiven, cityApplied] = await Promise.all([
    db
      .select({
        id: gifts.id,
        item: gifts.itemName,
        itemNow: wallItems.name,
        quantity: gifts.quantity,
        giftCents: gifts.giftCents,
        tipCents: gifts.tipCents,
        feeCents: gifts.feeCents,
        status: gifts.status,
        paidAt: gifts.paidAt,
        createdAt: gifts.createdAt,
        paymentId: gifts.stripePaymentIntentId,
        giverEmail: users.email,
        giverName: users.name,
      })
      .from(gifts)
      .innerJoin(wallItems, eq(wallItems.id, gifts.itemId))
      .leftJoin(users, eq(users.id, gifts.userId))
      .where(and(eq(wallItems.signupId, id), paidOrBack))
      .orderBy(desc(sql`coalesce(${gifts.paidAt}, ${gifts.createdAt})`)),
    db
      .select({
        id: wallUnits.id,
        giftId: gifts.id,
        status: wallUnits.status,
        heldNow: sql<boolean>`(${wallUnits.status} = 'held' and ${wallUnits.heldUntil} >= now())`,
        cents: sql<number>`coalesce(${wallUnits.payCents}, ${gifts.giftCents} / ${gifts.quantity})::int`,
        batchId: wallUnits.batchId,
        giftStatus: gifts.status,
        itemName: wallItems.name,
        createdAt: wallUnits.createdAt,
        redeemedAt: wallUnits.redeemedAt,
        transferId: wallUnits.transferId,
        transferCents: wallUnits.transferCents,
        transferredAt: wallUnits.transferredAt,
      })
      .from(wallUnits)
      .innerJoin(wallItems, eq(wallItems.id, wallUnits.itemId))
      .innerJoin(gifts, eq(gifts.id, wallUnits.giftId))
      .where(and(eq(wallItems.signupId, id), paidOrBack))
      .orderBy(asc(wallUnits.createdAt)),
    db
      .select({
        count: sql<number>`count(*)::int`,
        cents: sql<number>`coalesce(sum(${gifts.giftCents}), 0)::int`,
      })
      .from(gifts)
      .where(inCity),
    db
      .select({
        cents: sql<number>`coalesce(sum(${giftApplications.cents}), 0)::int`,
      })
      .from(giftApplications)
      .innerJoin(gifts, eq(gifts.id, giftApplications.giftId))
      .where(inCity),
  ]);
  const paidIds = new Set(
    rows.filter((row) => row.status === "paid").map((row) => row.id),
  );
  const totals: AdminBusinessMoney["totals"] = {
    gifts: paidIds.size,
    givenCents: 0,
    waiting: 0,
    waitingCents: 0,
    handed: 0,
    paidCents: 0,
    owedCents: 0,
    refundedCents: 0,
  };
  for (const row of rows) {
    if (row.status === "paid") totals.givenCents += row.giftCents;
    else totals.refundedCents += row.giftCents;
  }
  const unitsOf = new Map<
    string,
    AdminBusinessMoney["gifts"][number]["units"]
  >();
  const batches = new Map<
    string,
    { item: string; quantity: number; cents: number; at: Date; paid: boolean }
  >();
  for (const unit of units) {
    const status =
      unit.status === "redeemed"
        ? "handed"
        : unit.status === "void"
          ? "void"
          : unit.heldNow
            ? "held"
            : "waiting";
    // What was paid counts whatever became of the gift; the rest only while
    // the gift stands, as a payout does.
    if (unit.transferId) totals.paidCents += unit.transferCents ?? 0;
    // One an admin covered from gifts of money stands while its gift does.
    const key = unit.batchId ?? unit.giftId;
    // One taken back, or whose gift was refunded, is off the wall for good.
    if (unit.batchId && status !== "void") {
      const batch = batches.get(unit.batchId) ?? {
        item: unit.itemName,
        quantity: 0,
        cents: 0,
        at: unit.createdAt,
        paid: false,
      };
      batch.quantity += 1;
      batch.cents += unit.cents;
      if (unit.giftStatus === "paid") {
        batch.paid = true;
        totals.givenCents += unit.cents;
      }
      batches.set(unit.batchId, batch);
    }
    if (unit.batchId ? unit.giftStatus === "paid" : paidIds.has(unit.giftId)) {
      if (status === "handed") {
        totals.handed += 1;
        if (!unit.transferId) totals.owedCents += unit.cents;
      } else if (status !== "void") {
        totals.waiting += 1;
        totals.waitingCents += unit.cents;
      }
    }
    const list = unitsOf.get(key) ?? [];
    list.push({
      id: unit.id,
      status,
      cents: unit.cents,
      handedAt: unit.redeemedAt?.toISOString() ?? null,
      paidCents: unit.transferId ? (unit.transferCents ?? 0) : null,
      paidAt: unit.transferredAt?.toISOString() ?? null,
      transferId: unit.transferId,
    });
    unitsOf.set(key, list);
  }
  totals.gifts += [...batches.values()].filter((batch) => batch.paid).length;
  const covered: AdminBusinessMoney["gifts"] = [...batches].map(
    ([batchId, batch]) => ({
      id: batchId,
      item: batch.item,
      quantity: batch.quantity,
      giftCents: batch.cents,
      tipCents: 0,
      feeCents: 0,
      status: batch.paid ? ("paid" as const) : ("refunded" as const),
      paidAt: batch.at.toISOString(),
      giverEmail: null,
      giverName: "Gifts of money, applied by an admin",
      paymentId: null,
      units: unitsOf.get(batchId) ?? [],
    }),
  );
  const body: AdminBusinessMoney = {
    business: {
      id,
      name: place.name ?? "",
      area:
        place.city && place.state
          ? areaText({ city: place.city, state: place.state })
          : null,
      payouts: !place.account ? "none" : place.ready ? "ready" : "started",
    },
    totals,
    city:
      hasCity && place.city && place.state
        ? {
            area: areaText({ city: place.city, state: place.state }),
            count: cityGiven[0]?.count ?? 0,
            giftCents: cityGiven[0]?.cents ?? 0,
            appliedCents: cityApplied[0]?.cents ?? 0,
          }
        : null,
    gifts: [
      ...covered,
      ...rows.slice(0, 300).map((row) => ({
        id: row.id,
        item: row.item ?? row.itemNow,
        quantity: row.quantity,
        giftCents: row.giftCents,
        tipCents: row.tipCents,
        feeCents: row.feeCents,
        status:
          row.status === "refunded" ? ("refunded" as const) : ("paid" as const),
        paidAt: (row.paidAt ?? row.createdAt).toISOString(),
        giverEmail: row.giverEmail,
        giverName: row.giverName,
        paymentId: row.paymentId,
        units: unitsOf.get(row.id) ?? [],
      })),
    ].sort((a, b) => b.paidAt.localeCompare(a.paidAt)),
  };
  return c.json(body);
});

// Any logo, approved or not, so an admin can look before approving.
admin.get("/signups/:id/logo", requireAdmin, async (c) => {
  const id = c.req.param("id");
  if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
  const [row] = await getDb(c.env.DATABASE_URL)
    .select({
      data: signups.logoData,
      key: signups.logoKey,
      type: signups.logoType,
    })
    .from(signups)
    .where(eq(signups.id, id))
    .limit(1);
  const logo = await logoBytes(c.env, row);
  if (!logo) return c.json({ error: "not_found" }, 404);
  return c.body(logo.bytes, 200, logoHeaders(logo.type, "no-store"));
});

// Adds or replaces a business's logo for it, for one that sent none. The
// picture is the request body; what the browser says it is counts for nothing.
// It is kept as the business's own upload would be, so the business can change
// or remove it, and it is public as soon as the business is.
admin.put("/signups/:id/logo", requireAdmin, async (c) => {
  const id = c.req.param("id");
  if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
  const bucket = c.env.MEDIA;
  if (!bucket) return c.json({ error: "media_off" }, 503);
  const { business } = await readAppSettings(c.env.DATABASE_URL);
  const maxBytes = business.maxLogoMb * 1024 * 1024;
  const tooBig = () => c.json({ error: "media_too_big", maxBytes }, 413);
  if (Number(c.req.header("content-length") ?? 0) > maxBytes) return tooBig();
  const bytes = new Uint8Array(await c.req.arrayBuffer());
  if (bytes.byteLength > maxBytes) return tooBig();
  const type = LogoTypeSchema.options.find(
    (one) => bytes.byteLength >= 16 && looksLike(one, bytes),
  );
  if (!type) return c.json({ error: "media_type_not_allowed" }, 415);
  const db = getDb(c.env.DATABASE_URL);
  const [before] = await db
    .select({
      key: signups.logoKey,
      type: signups.logoType,
      name: signups.organizationName,
      kind: signups.kind,
    })
    .from(signups)
    .where(eq(signups.id, id))
    .limit(1);
  if (!before || before.kind !== "organization") {
    return c.json({ error: "not_found" }, 404);
  }
  const key = crypto.randomUUID();
  await bucket.put(key, bytes, { httpMetadata: { contentType: type } });
  await db
    .update(signups)
    .set({ logoKey: key, logoType: type, logoData: null })
    .where(eq(signups.id, id));
  await forgetFile(bucket, before.key);
  await recordAudit(
    c,
    c.var.admin.email,
    before.type ? "signup_logo_replaced" : "signup_logo_added",
    id,
    before.name ?? "",
  );
  return c.json({ ok: true });
});

// Takes a logo down, for one that should not be public. The business can send
// another from the app.
admin.delete("/signups/:id/logo", requireAdmin, async (c) => {
  const id = c.req.param("id");
  if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
  const db = getDb(c.env.DATABASE_URL);
  const [before] = await db
    .select({
      key: signups.logoKey,
      type: signups.logoType,
      name: signups.organizationName,
    })
    .from(signups)
    .where(eq(signups.id, id))
    .limit(1);
  if (!before?.type) return c.json({ error: "not_found" }, 404);
  await db
    .update(signups)
    .set({ logoData: null, logoType: null, logoKey: null })
    .where(eq(signups.id, id));
  if (before.key) await c.env.MEDIA?.delete(before.key).catch(() => {});
  await recordAudit(
    c,
    c.var.admin.email,
    "signup_logo_removed",
    id,
    before.name ?? "",
  );
  return c.json({ ok: true });
});

async function setApproval(id: string, approved: boolean, url: string) {
  const [row] = await getDb(url)
    .update(signups)
    .set({ approvedAt: approved ? new Date() : null })
    .where(sql`${signups.id} = ${id} and ${signups.kind} = 'organization'`)
    .returning({
      name: signups.organizationName,
      applicant: signups.createdByUserId,
      email: signups.email,
    });
  return row;
}

admin.post("/signups/:id/approve", requireAdmin, async (c) => {
  const id = c.req.param("id");
  if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
  // Whether it was approved before this, so pressing the button twice never
  // writes to the business twice.
  const [before] = await getDb(c.env.DATABASE_URL)
    .select({ approvedAt: signups.approvedAt })
    .from(signups)
    .where(eq(signups.id, id))
    .limit(1);
  const row = await setApproval(id, true, c.env.DATABASE_URL);
  if (!row) return c.json({ error: "not_found" }, 404);
  await recordAudit(
    c,
    c.var.admin.email,
    "signup_approved",
    id,
    row.name ?? "",
  );
  const { business } = await readAppSettings(c.env.DATABASE_URL);
  // The account that sent the sign-up from the app manages its wall, if it does
  // not already.
  if (row.applicant) {
    const added = await getDb(c.env.DATABASE_URL)
      .insert(wallManagers)
      .values({ signupId: id, userId: row.applicant })
      .onConflictDoNothing()
      .returning({ userId: wallManagers.userId });
    if (added.length > 0) {
      const [who] = await getDb(c.env.DATABASE_URL)
        .select({ email: users.email })
        .from(users)
        .where(eq(users.id, row.applicant))
        .limit(1);
      await recordAudit(
        c,
        c.var.admin.email,
        "wall_manager_added",
        id,
        `${who?.email ?? ""} (sent the sign-up)`,
      );
    }
  }
  const [taken, waiting] = await Promise.all([
    managersOf(c.env.DATABASE_URL, id),
    invitesOf(c.env.DATABASE_URL, id),
  ]);
  if (!business.inviteOnApproval || before?.approvedAt) {
    return c.json({ ok: true });
  }
  // Someone already runs this wall: tell the business it is approved.
  if (taken.length > 0) {
    const site = await readSiteSettings(c.env.DATABASE_URL);
    await sendEmail(
      c.env,
      businessApproved({
        to: row.email,
        organizationName: row.name ?? "",
        contactEmail: site.contactEmail,
      }),
    );
    return c.json({ ok: true });
  }
  // Nobody has set up a sign-in yet. The address on the sign-up gets a fresh
  // one-time code, unless an admin has invited someone else to run the wall.
  if (waiting.every((invite) => invite.email === row.email)) {
    const { emailed } = await createInvite(c.env, {
      signupId: id,
      email: row.email,
      send: true,
      approved: true,
    });
    await recordAudit(
      c,
      c.var.admin.email,
      "wall_invite_sent",
      id,
      `${row.email} (the sign-up's address)${emailed ? "" : ", not emailed"}`,
    );
    return c.json({ ok: true, invited: { email: row.email, emailed } });
  }
  return c.json({ ok: true });
});

admin.post("/signups/:id/unapprove", requireAdmin, async (c) => {
  const id = c.req.param("id");
  if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
  const row = await setApproval(id, false, c.env.DATABASE_URL);
  if (!row) return c.json({ error: "not_found" }, 404);
  await recordAudit(
    c,
    c.var.admin.email,
    "signup_approval_removed",
    id,
    row.name ?? "",
  );
  return c.json({ ok: true });
});

// Hide a business from the map, show it again, or move its pin by hand.
admin.post("/signups/:id/map", requireAdmin, async (c) => {
  const id = c.req.param("id");
  if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
  const parsed = AdminMapUpdateSchema.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
  const { showOnMap, latitude, longitude } = parsed.data;

  const [row] = await getDb(c.env.DATABASE_URL)
    .update(signups)
    .set({
      ...(showOnMap === undefined ? {} : { showOnMap }),
      ...(latitude === undefined ? {} : { latitude, longitude }),
    })
    .where(sql`${signups.id} = ${id} and ${signups.kind} = 'organization'`)
    .returning({ name: signups.organizationName });
  if (!row) return c.json({ error: "not_found" }, 404);

  const email = c.var.admin.email;
  if (showOnMap !== undefined) {
    await recordAudit(
      c,
      email,
      showOnMap ? "map_shown" : "map_hidden",
      id,
      row.name ?? "",
    );
  }
  if (latitude !== undefined) {
    await recordAudit(c, email, "map_pin_moved", id, row.name ?? "");
  }
  return c.json({ ok: true });
});

// Look the stored address up again, for when the first try found nothing.
admin.post("/signups/:id/geocode", requireAdmin, async (c) => {
  const id = c.req.param("id");
  if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
  const db = getDb(c.env.DATABASE_URL);
  const [row] = await db
    .select({
      name: signups.organizationName,
      address: signups.address,
      city: signups.city,
      state: signups.state,
      postalCode: signups.postalCode,
    })
    .from(signups)
    .where(sql`${signups.id} = ${id} and ${signups.kind} = 'organization'`)
    .limit(1);
  if (!row) return c.json({ error: "not_found" }, 404);
  if (!row.address || !row.city || !row.state || !row.postalCode) {
    return c.json({ error: "no_address" }, 422);
  }
  const pin = await geocode({
    address: row.address,
    city: row.city,
    state: row.state,
    postalCode: row.postalCode,
  });
  if (!pin) return c.json({ error: "not_found_on_map" }, 422);
  await db.update(signups).set(pin).where(eq(signups.id, id));
  await recordAudit(c, c.var.admin.email, "map_pin_found", id, row.name ?? "");
  return c.json({ ok: true, ...pin });
});

// Marks a business as one made for testing, or takes the mark off. Only
// testers see a test business, and it is kept out of the feed, the city lists
// and invitations. Nothing about its items, gifts or payouts changes.
admin.put("/signups/:id/test", requireAdmin, async (c) => {
  const id = c.req.param("id");
  if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
  const parsed = TestMarkSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
  const [row] = await getDb(c.env.DATABASE_URL)
    .update(signups)
    .set({ isTest: parsed.data.on })
    .where(and(eq(signups.id, id), eq(signups.kind, "organization")))
    .returning({
      email: signups.email,
      organizationName: signups.organizationName,
    });
  if (!row) return c.json({ error: "not_found" }, 404);
  await recordAudit(
    c,
    c.var.admin.email,
    parsed.data.on ? "signup_marked_test" : "signup_unmarked_test",
    id,
    row.organizationName ?? row.email,
  );
  return c.json({ ok: true });
});

// Makes a person a tester, who is also shown test businesses, or stops that.
admin.put("/users/:id/tester", requireAdmin, async (c) => {
  const id = c.req.param("id");
  if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
  const parsed = TestMarkSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
  const [row] = await getDb(c.env.DATABASE_URL)
    .update(users)
    .set({ isTester: parsed.data.on })
    .where(eq(users.id, id))
    .returning({ email: users.email });
  if (!row) return c.json({ error: "not_found" }, 404);
  await recordAudit(
    c,
    c.var.admin.email,
    parsed.data.on ? "user_made_tester" : "user_unmade_tester",
    id,
    row.email,
  );
  return c.json({ ok: true });
});

// Puts a sign-up away, or brings it back. Hidden organizations leave the home page
// and the map but keep their approval, logo and pin for when they return.
for (const action of ["hide", "unhide"] as const) {
  admin.post(`/signups/:id/${action}`, requireAdmin, async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
    const [row] = await getDb(c.env.DATABASE_URL)
      .update(signups)
      .set({ hiddenAt: action === "hide" ? new Date() : null })
      .where(eq(signups.id, id))
      .returning({
        email: signups.email,
        organizationName: signups.organizationName,
      });
    if (!row) return c.json({ error: "not_found" }, 404);
    await recordAudit(
      c,
      c.var.admin.email,
      action === "hide" ? "signup_hidden" : "signup_shown",
      id,
      row.organizationName ?? row.email,
    );
    return c.json({ ok: true });
  });

  // The same for a person's app account. Hiding signs them out everywhere, and they
  // cannot sign in until an admin brings the account back.
  admin.post(`/users/:id/${action}`, requireAdmin, async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
    const db = getDb(c.env.DATABASE_URL);
    const [row] = await db
      .update(users)
      .set({ hiddenAt: action === "hide" ? new Date() : null })
      .where(eq(users.id, id))
      .returning({ email: users.email });
    if (!row) return c.json({ error: "not_found" }, 404);
    if (action === "hide") {
      await db.delete(userSessions).where(eq(userSessions.userId, id));
    }
    await recordAudit(
      c,
      c.var.admin.email,
      action === "hide" ? "user_hidden" : "user_shown",
      id,
      row.email,
    );
    return c.json({ ok: true });
  });
}

// Who may manage a business's wall from the app.
async function managersOf(databaseUrl: string, signupId: string) {
  const db = getDb(databaseUrl);
  const rows = await db
    .select({
      userId: users.id,
      email: users.email,
      name: users.name,
      role: wallManagers.role,
    })
    .from(wallManagers)
    .innerJoin(users, eq(users.id, wallManagers.userId))
    .where(eq(wallManagers.signupId, signupId))
    .orderBy(asc(users.email));
  const checked = new Set(
    (
      await db.select({ userId: userIdentities.userId }).from(userIdentities)
    ).map((row) => row.userId),
  );
  const managers: WallManager[] = rows.map((row) => ({
    ...row,
    role: roleFrom(row.role),
    emailChecked: checked.has(row.userId),
  }));
  return managers;
}

// Sends the business its getting-started email again, to the address on its
// sign-up. With nobody managing the wall yet, it carries a fresh one-time code,
// and any earlier code for that address stops working. When the email cannot be
// sent, the code is shown to the admin once to pass on.
// Corrects the address on a sign-up, for one that was mistyped. A code waiting for
// the old address is dropped, so nobody at the wrong address can use it. People
// who already manage the wall are untouched: they sign in with their own account.
admin.post("/signups/:id/email", requireAdmin, async (c) => {
  const id = c.req.param("id");
  if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
  const parsed = SignupEmailInputSchema.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
  const db = getDb(c.env.DATABASE_URL);
  const [place] = await db
    .select({
      email: signups.email,
      kind: signups.kind,
      name: signups.organizationName,
    })
    .from(signups)
    .where(eq(signups.id, id))
    .limit(1);
  if (!place) return c.json({ error: "not_found" }, 404);
  const email = parsed.data.email;
  if (email === place.email) return c.json({ email });
  // One sign-up of each kind for an address.
  const [taken] = await db
    .select({ id: signups.id })
    .from(signups)
    .where(and(eq(signups.kind, place.kind), eq(signups.email, email)))
    .limit(1);
  if (taken) return c.json({ error: "email_in_use" }, 409);
  await db.update(signups).set({ email }).where(eq(signups.id, id));
  await db
    .delete(wallInvites)
    .where(
      and(
        eq(wallInvites.signupId, id),
        eq(wallInvites.email, place.email),
        isNull(wallInvites.usedAt),
      ),
    );
  await recordAudit(
    c,
    c.var.admin.email,
    "signup_email_changed",
    id,
    `${place.email} to ${email} for ${place.name ?? "a sign-up"}`,
  );
  return c.json({ email });
});

admin.post("/signups/:id/onboarding-email", requireAdmin, async (c) => {
  const id = c.req.param("id");
  if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
  const [place] = await getDb(c.env.DATABASE_URL)
    .select({
      email: signups.email,
      contactName: signups.name,
      name: signups.organizationName,
      approvedAt: signups.approvedAt,
    })
    .from(signups)
    .where(and(eq(signups.id, id), eq(signups.kind, "organization")))
    .limit(1);
  if (!place) return c.json({ error: "not_found" }, 404);
  const asked = OnboardingEmailInputSchema.safeParse(
    await c.req.json().catch(() => ({})),
  );
  const showCode = asked.success && asked.data.showCode;
  const [managers, site] = await Promise.all([
    managersOf(c.env.DATABASE_URL, id),
    readSiteSettings(c.env.DATABASE_URL),
  ]);
  const about = {
    to: place.email,
    organizationName: place.name ?? "",
    contactEmail: site.contactEmail,
  };
  let emailed = false;
  let code: string | null = null;
  if (showCode) {
    // Nothing is emailed. A code only makes sense while nobody signs in for the
    // business; otherwise the page is told there is none to show.
    if (managers.length === 0) {
      const invite = await createInvite(c.env, {
        signupId: id,
        email: place.email,
        send: false,
        approved: Boolean(place.approvedAt),
      });
      code = invite.code;
    }
  } else if (managers.length > 0) {
    // Someone already signs in for this business, so no code is needed.
    emailed = await sendEmail(
      c.env,
      place.approvedAt
        ? businessApproved(about)
        : signupConfirmation({
            ...about,
            contactName: place.contactName ?? "",
            setup: "signed_in",
          }),
    );
  } else if (place.approvedAt) {
    const invite = await createInvite(c.env, {
      signupId: id,
      email: place.email,
      send: true,
      approved: true,
    });
    emailed = invite.emailed;
    code = invite.code;
  } else {
    const invite = await createInvite(c.env, {
      signupId: id,
      email: place.email,
      send: false,
      approved: false,
    });
    code = invite.code;
    emailed = await sendEmail(
      c.env,
      signupConfirmation({
        ...about,
        contactName: place.contactName ?? "",
        setup: { code: invite.code, days: invite.days },
      }),
    );
  }
  await recordAudit(
    c,
    c.var.admin.email,
    "onboarding_email_resent",
    id,
    `${place.email} for ${place.name ?? "a business"}${code ? ", with a new code" : ""}${showCode ? ", code shown to the admin" : emailed ? "" : ", not emailed"}`,
  );
  return c.json({
    email: place.email,
    emailed,
    // True when someone already signs in for the business, so no code exists.
    hasManager: managers.length > 0,
    // Shown once, only when a code was made and could not be emailed.
    code: emailed ? null : code,
    invites: await invitesOf(c.env.DATABASE_URL, id),
  });
});

admin.get("/signups/:id/managers", requireAdmin, async (c) => {
  const id = c.req.param("id");
  if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
  return c.json({
    managers: await managersOf(c.env.DATABASE_URL, id),
    invites: await invitesOf(c.env.DATABASE_URL, id),
  });
});

// Lets an app account manage the wall. The admin vouches that the account belongs
// to the business; a matching email alone proves nothing. When no account has the
// address yet, the person is invited: a one-time code goes to the address, or is
// shown to the admin to pass on.
admin.post("/signups/:id/managers", requireAdmin, async (c) => {
  const id = c.req.param("id");
  if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
  const parsed = WallManagerInputSchema.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
  const db = getDb(c.env.DATABASE_URL);
  const [place] = await db
    .select({ name: signups.organizationName })
    .from(signups)
    .where(and(eq(signups.id, id), eq(signups.kind, "organization")))
    .limit(1);
  if (!place) return c.json({ error: "not_found" }, 404);
  const [user] = await db
    .select({ id: users.id, email: users.email })
    .from(users)
    .where(eq(users.email, parsed.data.email))
    .limit(1);
  if (!user) {
    const { code, emailed } = await createInvite(c.env, {
      signupId: id,
      email: parsed.data.email,
      send: !parsed.data.showCode,
      approved: false,
      role: parsed.data.role,
    });
    await recordAudit(
      c,
      c.var.admin.email,
      "wall_invite_sent",
      id,
      `${parsed.data.email} as ${parsed.data.role} for ${place.name ?? "a business"}${emailed ? "" : ", not emailed"}`,
    );
    return c.json({
      managers: await managersOf(c.env.DATABASE_URL, id),
      invites: await invitesOf(c.env.DATABASE_URL, id),
      invited: {
        email: parsed.data.email,
        emailed,
        // Shown once, only when it was not emailed.
        code: emailed ? null : code,
      },
    });
  }
  await db
    .insert(wallManagers)
    .values({ signupId: id, userId: user.id, role: parsed.data.role })
    .onConflictDoNothing();
  await recordAudit(
    c,
    c.var.admin.email,
    "wall_manager_added",
    id,
    `${user.email} as ${parsed.data.role} for ${place.name ?? "a business"}`,
  );
  return c.json({
    managers: await managersOf(c.env.DATABASE_URL, id),
    invites: await invitesOf(c.env.DATABASE_URL, id),
  });
});

admin.delete("/signups/:id/invites/:inviteId", requireAdmin, async (c) => {
  const id = c.req.param("id");
  const inviteId = c.req.param("inviteId");
  if (!UUID.test(id) || !UUID.test(inviteId)) {
    return c.json({ error: "not_found" }, 404);
  }
  const [gone] = await getDb(c.env.DATABASE_URL)
    .delete(wallInvites)
    .where(and(eq(wallInvites.id, inviteId), eq(wallInvites.signupId, id)))
    .returning({ email: wallInvites.email });
  if (!gone) return c.json({ error: "not_found" }, 404);
  await recordAudit(
    c,
    c.var.admin.email,
    "wall_invite_cancelled",
    id,
    gone.email,
  );
  return c.json({
    managers: await managersOf(c.env.DATABASE_URL, id),
    invites: await invitesOf(c.env.DATABASE_URL, id),
  });
});

// Changes what someone is at a business: an admin runs it, an employee works the
// counter. The last admin stays one, so a business is never left with nobody to
// run it; remove the person instead if that is what is meant.
admin.put("/signups/:id/managers/:userId", requireAdmin, async (c) => {
  const id = c.req.param("id");
  const userId = c.req.param("userId");
  if (!UUID.test(id) || !UUID.test(userId)) {
    return c.json({ error: "not_found" }, 404);
  }
  const parsed = WallManagerRoleInputSchema.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
  const db = getDb(c.env.DATABASE_URL);
  const now = await managersOf(c.env.DATABASE_URL, id);
  const person = now.find((row) => row.userId === userId);
  if (!person) return c.json({ error: "not_found" }, 404);
  const { role } = parsed.data;
  if (person.role !== role) {
    const admins = now.filter((row) => row.role === "admin");
    if (role === "employee" && admins.length === 1) {
      return c.json({ error: "last_admin" }, 409);
    }
    await db
      .update(wallManagers)
      .set({ role })
      .where(
        and(eq(wallManagers.signupId, id), eq(wallManagers.userId, userId)),
      );
    await recordAudit(
      c,
      c.var.admin.email,
      "wall_manager_role_changed",
      id,
      `${person.email} to ${role}`,
    );
  }
  return c.json({
    managers: await managersOf(c.env.DATABASE_URL, id),
    invites: await invitesOf(c.env.DATABASE_URL, id),
  });
});

admin.delete("/signups/:id/managers/:userId", requireAdmin, async (c) => {
  const id = c.req.param("id");
  const userId = c.req.param("userId");
  if (!UUID.test(id) || !UUID.test(userId)) {
    return c.json({ error: "not_found" }, 404);
  }
  const db = getDb(c.env.DATABASE_URL);
  const [gone] = await db
    .delete(wallManagers)
    .where(and(eq(wallManagers.signupId, id), eq(wallManagers.userId, userId)))
    .returning({ userId: wallManagers.userId });
  if (!gone) return c.json({ error: "not_found" }, 404);
  const [user] = await db
    .select({ email: users.email })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  await recordAudit(
    c,
    c.var.admin.email,
    "wall_manager_removed",
    id,
    user?.email,
  );
  return c.json({
    managers: await managersOf(c.env.DATABASE_URL, id),
    invites: await invitesOf(c.env.DATABASE_URL, id),
  });
});

// Removes a website sign-up for good, logo and map pin included. Refused while
// something a giver paid for is still waiting on its wall, because deleting the
// business would make that money's purpose disappear.
admin.delete("/signups/:id", requireAdmin, async (c) => {
  const id = c.req.param("id");
  if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
  const [paid] = await getDb(c.env.DATABASE_URL)
    .select({ id: wallUnits.id })
    .from(wallUnits)
    .innerJoin(wallItems, eq(wallItems.id, wallUnits.itemId))
    .where(
      and(
        eq(wallItems.signupId, id),
        isNotNull(wallUnits.giftId),
        inArray(wallUnits.status, ["available", "held"]),
      ),
    )
    .limit(1);
  if (paid) return c.json({ error: "has_covered_items" }, 409);
  const [row] = await getDb(c.env.DATABASE_URL)
    .delete(signups)
    .where(eq(signups.id, id))
    .returning({
      email: signups.email,
      organizationName: signups.organizationName,
      logoKey: signups.logoKey,
    });
  if (!row) return c.json({ error: "not_found" }, 404);
  if (row.logoKey) await c.env.MEDIA?.delete(row.logoKey).catch(() => {});
  await recordAudit(
    c,
    c.var.admin.email,
    "signup_deleted",
    id,
    row.organizationName ?? row.email,
  );
  return c.json({ ok: true });
});

// People with an account in the mobile app.
admin.get("/users", requireAdmin, async (c) => {
  const db = getDb(c.env.DATABASE_URL);
  const [rows, identities, passwords, giftCounts] = await Promise.all([
    db
      .select({
        id: users.id,
        email: users.email,
        name: users.name,
        hiddenAt: users.hiddenAt,
        isTester: users.isTester,
        createdAt: users.createdAt,
        handle: users.handle,
        avatarKey: users.avatarKey,
        avatarType: users.avatarType,
      })
      .from(users)
      .orderBy(desc(users.createdAt))
      .limit(500),
    db
      .select({
        userId: userIdentities.userId,
        provider: userIdentities.provider,
      })
      .from(userIdentities),
    db.select({ userId: userPasswords.userId }).from(userPasswords),
    db
      .select({ userId: gifts.userId, count: sql<number>`count(*)::int` })
      .from(gifts)
      .groupBy(gifts.userId),
  ]);

  const ways = new Map<string, Set<string>>();
  const add = (userId: string, way: string) =>
    ways.set(userId, (ways.get(userId) ?? new Set()).add(way));
  for (const row of identities) add(row.userId, row.provider);
  for (const row of passwords) add(row.userId, "password");
  const counts = new Map(giftCounts.map((row) => [row.userId, row.count]));

  const body: { users: AdminUser[] } = {
    users: rows.map(({ avatarKey, avatarType, ...row }) => ({
      ...row,
      avatar: avatarOf(avatarKey, avatarType),
      signInWith: [...(ways.get(row.id) ?? [])].sort(),
      gifts: counts.get(row.id) ?? 0,
      hiddenAt: row.hiddenAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
    })),
  };
  return c.json(body);
});

// Removes the person, every way they sign in and every phone they are signed in on.
// Their gifts stay for the books, with no link to them. Cannot be undone.
// Takes away a person's public name, for one that should not be shown. They
// go back to first name and last initial, and may choose another.
admin.delete("/users/:id/handle", requireAdmin, async (c) => {
  const id = c.req.param("id");
  if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
  const db = getDb(c.env.DATABASE_URL);
  const [before] = await db
    .select({ email: users.email, handle: users.handle })
    .from(users)
    .where(eq(users.id, id));
  if (!before?.handle) return c.json({ error: "not_found" }, 404);
  await db
    .update(users)
    .set({ handle: null, handleKey: null })
    .where(eq(users.id, id));
  await recordAudit(
    c,
    c.var.admin.email,
    "user_handle_removed",
    id,
    `${before.email}: ${before.handle}`,
  );
  return c.json({ ok: true });
});

// Takes down a person's picture, for one that should not be shown.
admin.delete("/users/:id/avatar", requireAdmin, async (c) => {
  const id = c.req.param("id");
  if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
  const db = getDb(c.env.DATABASE_URL);
  const [before] = await db
    .select({ email: users.email, key: users.avatarKey })
    .from(users)
    .where(eq(users.id, id));
  if (!before?.key) return c.json({ error: "not_found" }, 404);
  await db
    .update(users)
    .set({ avatarKey: null, avatarType: null })
    .where(eq(users.id, id));
  await forgetFile(c.env.MEDIA, before.key);
  await recordAudit(
    c,
    c.var.admin.email,
    "user_avatar_removed",
    id,
    before.email,
  );
  return c.json({ ok: true });
});

admin.delete("/users/:id", requireAdmin, async (c) => {
  const id = c.req.param("id");
  if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
  const [row] = await getDb(c.env.DATABASE_URL)
    .delete(users)
    .where(eq(users.id, id))
    .returning({ email: users.email, avatarKey: users.avatarKey });
  if (!row) return c.json({ error: "not_found" }, 404);
  await forgetFile(c.env.MEDIA, row.avatarKey);
  await recordAudit(c, c.var.admin.email, "user_deleted", id, row.email);
  return c.json({ ok: true });
});

admin.get("/settings", requireAdmin, async (c) =>
  c.json(await readSiteSettings(c.env.DATABASE_URL)),
);

admin.put("/settings", requireAdmin, async (c) => {
  const parsed = SiteSettingsSchema.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success) {
    return c.json(
      {
        error: "invalid_request",
        fields: parsed.error.issues.map((i) => i.path.join(".")),
      },
      400,
    );
  }
  const email = c.var.admin.email;
  const before = await readSiteSettings(c.env.DATABASE_URL);
  await getDb(c.env.DATABASE_URL)
    .insert(settings)
    .values({ key: SITE_SETTINGS_KEY, value: parsed.data, updatedBy: email })
    .onConflictDoUpdate({
      target: settings.key,
      set: { value: parsed.data, updatedBy: email, updatedAt: new Date() },
    });
  await forgetTeamMedia(c.env.MEDIA, before.team, parsed.data.team);
  await recordAudit(c, email, "site_settings_changed");
  return c.json(parsed.data);
});

admin.get("/app-settings", requireAdmin, async (c) =>
  c.json(await readAppSettings(c.env.DATABASE_URL)),
);

admin.put("/app-settings", requireAdmin, async (c) => {
  const parsed = AppSettingsSchema.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success) {
    return c.json(
      {
        error: "invalid_request",
        fields: parsed.error.issues.map((i) => i.path.join(".")),
      },
      400,
    );
  }
  const email = c.var.admin.email;
  await getDb(c.env.DATABASE_URL)
    .insert(settings)
    .values({ key: APP_SETTINGS_KEY, value: parsed.data, updatedBy: email })
    .onConflictDoUpdate({
      target: settings.key,
      set: { value: parsed.data, updatedBy: email, updatedAt: new Date() },
    });
  await recordAudit(c, email, "app_settings_changed");
  return c.json(parsed.data);
});

admin.get("/audit", requireAdmin, async (c) => {
  const rows = await getDb(c.env.DATABASE_URL)
    .select()
    .from(auditLog)
    .orderBy(desc(auditLog.createdAt))
    .limit(100);
  const body: { entries: AuditEntry[] } = {
    entries: rows.map((row) => ({
      ...row,
      createdAt: row.createdAt.toISOString(),
    })),
  };
  return c.json(body);
});

admin.all("*", (c) => c.json({ error: "not_found" }, 404));
