import {
  ApprovalModeInputSchema,
  type BusinessRole,
  type ChecklistStep,
  type Giver,
  HoldResponseSchema,
  LogoTypeSchema,
  type ManagedWallsResponse,
  OrganizationTypeSchema,
  type PayoutLinkResponse,
  PickupSchema,
  RedeemTicketInputSchema,
  StaffAddInputSchema,
  type StaffAddResponse,
  type StaffResponse,
  StaffRoleInputSchema,
  StoreNumberInputSchema,
  WALL_MEDIA_TYPES,
  WallItemInputSchema,
  type WallMediaType,
  type WallPaymentsResponse,
  type WallPermissions,
  WallStockInputSchema,
  pickupClosesAt,
  shortName,
  thanksText,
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
import { Hono, type MiddlewareHandler } from "hono";
import { getDb } from "../db/client";
import {
  gifts,
  signups,
  thanks,
  users,
  wallInvites,
  wallItems,
  wallManagers,
  wallUnits,
} from "../db/schema";
import { avatarOf } from "../lib/avatar";
import { coverLeft, coveredToday } from "../lib/coverLimit";
import { createInvite } from "../lib/invites";
import { logger } from "../lib/logger";
import { logoBytes, logoHeaders } from "../lib/logo";
import {
  disconnectPayoutAccount,
  payOut,
  payoutAccount,
  payoutLink,
  stripeReady,
} from "../lib/payouts";
import { permissionsFor, roleFrom } from "../lib/persona";
import { afterResponse, pushToUsers } from "../lib/push";
import { type UserEnv, requireUser } from "../lib/userAuth";
import { readAppSettings } from "./appConfig";
import {
  approvalOf,
  claimsNeedAccount,
  clockIn,
  itemMedia,
  serveMedia,
  storedPickup,
  unitIsHeld,
  unitIsPaid,
  unitIsWaiting,
} from "./wall";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// What a business does with its own wall, from the app. An admin decides which app
// accounts manage which business (wall_managers); nothing here trusts an email.
export const businessRoutes = new Hono<UserEnv>();
businessRoutes.use("*", requireUser);

// What the person is at this business, or null when they do not work there.
async function roleAt(
  databaseUrl: string,
  userId: string,
  signupId: string,
): Promise<BusinessRole | null> {
  if (!UUID.test(signupId)) return null;
  const [row] = await getDb(databaseUrl)
    .select({ role: wallManagers.role })
    .from(wallManagers)
    .where(
      and(eq(wallManagers.userId, userId), eq(wallManagers.signupId, signupId)),
    )
    .limit(1);
  return row ? roleFrom(row.role) : null;
}

type WallEnv = UserEnv & {
  Variables: UserEnv["Variables"] & { role: BusinessRole };
};

// Routes with :wallId in the path: only for the people who work at that wall.
const requireWall: MiddlewareHandler<WallEnv> = async (c, next) => {
  const wallId = c.req.param("wallId") ?? "";
  const role = await roleAt(c.env.DATABASE_URL, c.var.user.id, wallId);
  if (!role) return c.json({ error: "not_found" }, 404);
  c.set("role", role);
  await next();
};

// After requireWall, requireItem or requireOwnBusiness: lets the request on only
// if the person's role may do this. The app hides what is refused here.
const allow =
  (what: keyof WallPermissions): MiddlewareHandler<WallEnv> =>
  async (c, next) => {
    const { business, wall } = await readAppSettings(c.env.DATABASE_URL);
    if (!permissionsFor(c.var.role, business, wall.ownStockEnabled)[what]) {
      return c.json({ error: "not_allowed" }, 403);
    }
    await next();
  };

// The business's logo: for its managers, and for the account that sent a sign-up
// that is still waiting, so a logo can be ready before an admin looks.
const requireOwnBusiness: MiddlewareHandler<WallEnv> = async (c, next) => {
  const wallId = c.req.param("wallId") ?? "";
  if (!UUID.test(wallId)) return c.json({ error: "not_found" }, 404);
  const role = await roleAt(c.env.DATABASE_URL, c.var.user.id, wallId);
  // Whoever sent a sign-up that is still waiting runs that business.
  c.set("role", role ?? "admin");
  if (!role) {
    const [waiting] = await getDb(c.env.DATABASE_URL)
      .select({ id: signups.id })
      .from(signups)
      .where(
        and(
          eq(signups.id, wallId),
          eq(signups.createdByUserId, c.var.user.id),
          isNull(signups.approvedAt),
        ),
      )
      .limit(1);
    if (!waiting) return c.json({ error: "not_found" }, 404);
  }
  await next();
};

// Where the app fetches a business's own logo. The end changes with the logo, so
// a phone never shows an old one.
const ownLogoUrl = (row: {
  id: string;
  logoType: string | null;
  logoKey: string | null;
}) =>
  row.logoType
    ? `/business/walls/${row.id}/logo?v=${(row.logoKey ?? "form").slice(0, 8)}`
    : null;

// Routes with :itemId in the path: only for an item on a wall the person manages.
type ItemEnv = WallEnv & {
  Variables: WallEnv["Variables"] & {
    item: typeof wallItems.$inferSelect;
  };
};
const requireItem: MiddlewareHandler<ItemEnv> = async (c, next) => {
  const itemId = c.req.param("itemId") ?? "";
  if (!UUID.test(itemId)) return c.json({ error: "not_found" }, 404);
  const [item] = await getDb(c.env.DATABASE_URL)
    .select()
    .from(wallItems)
    .where(and(eq(wallItems.id, itemId), isNull(wallItems.archivedAt)))
    .limit(1);
  const role =
    item && (await roleAt(c.env.DATABASE_URL, c.var.user.id, item.signupId));
  if (!item || !role) return c.json({ error: "not_found" }, 404);
  c.set("role", role);
  c.set("item", item);
  await next();
};

// How many of a giver's places a business is shown by name.
const GIVER_PLACES = 5;

// What a business may know of each giver: a short name, how long they have
// had an account, how many gifts they have paid for and where. Enough to see
// a real person who gives, and never an email.
async function giversById(
  db: ReturnType<typeof getDb>,
  ids: string[],
): Promise<Map<string, Giver>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map();
  const [people, counts, places] = await Promise.all([
    db
      .select({
        id: users.id,
        name: users.name,
        createdAt: users.createdAt,
        handle: users.handle,
        avatarKey: users.avatarKey,
        avatarType: users.avatarType,
      })
      .from(users)
      .where(inArray(users.id, unique)),
    db
      .select({ id: gifts.userId, n: sql<number>`count(*)::int` })
      .from(gifts)
      .where(and(inArray(gifts.userId, unique), eq(gifts.status, "paid")))
      .groupBy(gifts.userId),
    db
      .select({
        id: gifts.userId,
        place: signups.organizationName,
        n: sql<number>`count(*)::int`,
      })
      .from(gifts)
      .innerJoin(wallItems, eq(wallItems.id, gifts.itemId))
      .innerJoin(signups, eq(signups.id, wallItems.signupId))
      .where(and(inArray(gifts.userId, unique), eq(gifts.status, "paid")))
      .groupBy(gifts.userId, signups.id, signups.organizationName)
      .orderBy(desc(sql`count(*)`), asc(signups.organizationName)),
  ]);
  return new Map(
    people.map((person) => {
      const theirs = places.filter((row) => row.id === person.id);
      return [
        person.id,
        {
          name: shortName(person.name),
          handle: person.handle,
          avatar: avatarOf(person.avatarKey, person.avatarType),
          since: person.createdAt.toISOString(),
          gifts: counts.find((row) => row.id === person.id)?.n ?? 0,
          places: theirs
            .slice(0, GIVER_PLACES)
            .flatMap((row) => (row.place ? [row.place] : [])),
          placeCount: theirs.length,
        },
      ];
    }),
  );
}

// How many of the latest hand-overs a business is shown, and how far back.
const HANDED_SHOWN = 20;
const HANDED_DAYS = 14;

// Every wall the person manages, with its items and what is being held.
businessRoutes.get("/", async (c) => {
  const db = getDb(c.env.DATABASE_URL);
  const places = await db
    .select({
      id: signups.id,
      name: signups.organizationName,
      organizationType: signups.organizationType,
      storeNumber: signups.storeNumber,
      pickupApproval: signups.pickupApproval,
      logoType: signups.logoType,
      logoKey: signups.logoKey,
      approvedAt: signups.approvedAt,
      hiddenAt: signups.hiddenAt,
      pickup: signups.pickup,
      payoutsReady: signups.stripePayoutsReady,
      role: wallManagers.role,
    })
    .from(wallManagers)
    .innerJoin(signups, eq(signups.id, wallManagers.signupId))
    .where(eq(wallManagers.userId, c.var.user.id))
    .orderBy(asc(signups.organizationName));
  const ids = places.map((place) => place.id);
  // Businesses this person sent from the app that are still waiting for an admin.
  const pending = (
    await db
      .select({
        id: signups.id,
        name: signups.organizationName,
        logoType: signups.logoType,
        logoKey: signups.logoKey,
      })
      .from(signups)
      .where(
        and(
          eq(signups.createdByUserId, c.var.user.id),
          eq(signups.kind, "organization"),
          isNull(signups.approvedAt),
        ),
      )
      .orderBy(asc(signups.createdAt))
  )
    .filter((row) => !ids.includes(row.id))
    .map((row) => ({
      id: row.id,
      name: row.name ?? "",
      logoUrl: ownLogoUrl(row),
    }));
  if (ids.length === 0) {
    return c.json({ walls: [], pending } satisfies ManagedWallsResponse);
  }
  const { business, wall: wallSettings } = await readAppSettings(
    c.env.DATABASE_URL,
  );
  const now = new Date();
  const needAccount = await claimsNeedAccount(c.env);

  const items = await db
    .select({
      id: wallItems.id,
      signupId: wallItems.signupId,
      name: wallItems.name,
      description: wallItems.description,
      priceCents: wallItems.priceCents,
      pricePending: wallItems.pricePending,
      interested: sql<number>`(select count(*)::int from item_interest where item_interest.item_id = ${wallItems.id})`,
      active: wallItems.active,
      mediaKey: wallItems.mediaKey,
      mediaType: wallItems.mediaType,
      coverLimitPerDay: wallItems.coverLimitPerDay,
      available: sql<number>`(count(${wallUnits.id}) filter (where ${unitIsWaiting}))::int`,
      ownStock: sql<number>`(count(${wallUnits.id}) filter (where ${unitIsWaiting} and ${wallUnits.giftId} is null))::int`,
      paidWaiting: sql<number>`(count(${wallUnits.id}) filter (where ${unitIsWaiting} and ${unitIsPaid}))::int`,
      held: sql<number>`(count(${wallUnits.id}) filter (where ${unitIsHeld}))::int`,
      redeemed: sql<number>`(count(${wallUnits.id}) filter (where ${wallUnits.status} = 'redeemed'))::int`,
      // Every one the business has ever put up itself, whatever became of it.
      ownEver: sql<number>`(count(${wallUnits.id}) filter (where ${wallUnits.giftId} is null))::int`,
    })
    .from(wallItems)
    .leftJoin(wallUnits, eq(wallUnits.itemId, wallItems.id))
    .where(and(inArray(wallItems.signupId, ids), isNull(wallItems.archivedAt)))
    .groupBy(wallItems.id)
    .orderBy(asc(wallItems.createdAt));
  const holds = await db
    .select({
      id: wallUnits.id,
      signupId: wallItems.signupId,
      itemName: wallItems.name,
      // What they will be handed: the other item once they accepted one.
      itemId: sql<string>`coalesce(${wallUnits.substituteItemId}, ${wallItems.id})`,
      heldUntil: wallUnits.heldUntil,
      claimedAt: wallUnits.claimedAt,
      pickupAt: wallUnits.pickupAt,
      approval: wallUnits.approval,
      approvalAt: wallUnits.approvalAt,
      offerPickupAt: wallUnits.offerPickupAt,
      offerItem: sql<
        string | null
      >`(select name from wall_items where id = ${wallUnits.offerItemId})`,
      substitute: sql<
        string | null
      >`(select name from wall_items where id = ${wallUnits.substituteItemId})`,
      claimerName: users.name,
      claimerEmail: users.email,
    })
    .from(wallUnits)
    .innerJoin(wallItems, eq(wallItems.id, wallUnits.itemId))
    .leftJoin(users, eq(users.id, wallUnits.heldBy))
    .where(and(inArray(wallItems.signupId, ids), unitIsHeld))
    .orderBy(asc(wallUnits.heldUntil));
  // The latest handed over at each place, for the counter to look back on.
  const handed = await db
    .select({
      id: wallUnits.id,
      signupId: wallItems.signupId,
      itemName: wallItems.name,
      claimedAt: wallUnits.claimedAt,
      redeemedAt: wallUnits.redeemedAt,
      claimerName: users.name,
      claimerEmail: users.email,
    })
    .from(wallUnits)
    .innerJoin(wallItems, eq(wallItems.id, wallUnits.itemId))
    .leftJoin(users, eq(users.id, wallUnits.heldBy))
    .where(
      and(
        inArray(wallItems.signupId, ids),
        eq(wallUnits.status, "redeemed"),
        gt(
          wallUnits.redeemedAt,
          new Date(Date.now() - HANDED_DAYS * 86_400_000),
        ),
      ),
    )
    .orderBy(desc(wallUnits.redeemedAt))
    .limit(HANDED_SHOWN * Math.max(ids.length, 1));
  // The thank-you sent to the business for each, if any.
  const thanked = handed.length
    ? await db
        .select({ unitId: thanks.unitId, message: thanks.message })
        .from(thanks)
        .where(
          and(
            eq(thanks.recipient, "business"),
            inArray(
              thanks.unitId,
              handed.map((one) => one.id),
            ),
          ),
        )
    : [];
  // Who claimed, only when they had an account and Coverdit lets a business
  // see it. A guest has neither a name nor an email.
  const claimerOf = (row: {
    claimerName: string | null;
    claimerEmail: string | null;
  }) =>
    business.claimerDetailsShown && row.claimerEmail
      ? { name: row.claimerName, email: row.claimerEmail }
      : null;

  // How many of each limited item are left to cover today, on each place's clock.
  const left = new Map<string, number>();
  if (wallSettings.coverLimitsEnabled) {
    for (const place of places) {
      const limited = items.filter(
        (item) => item.signupId === place.id && item.coverLimitPerDay !== null,
      );
      const covered = await coveredToday(
        c.env.DATABASE_URL,
        limited.map((item) => item.id),
        storedPickup(place.pickup)?.timeZone ?? "",
        wallSettings.coverHoldMinutes,
      );
      for (const item of limited) {
        left.set(
          item.id,
          coverLeft(item.coverLimitPerDay, covered.get(item.id) ?? 0) ?? 0,
        );
      }
    }
  }

  const body: ManagedWallsResponse = {
    pending,
    walls: places.map((place) => {
      const own = items.filter((item) => item.signupId === place.id);
      const kind =
        OrganizationTypeSchema.safeParse(place.organizationType).data ??
        "one_location";
      const live = place.approvedAt !== null && place.hiddenAt === null;
      // The first steps, in order. A group that gives for free fills its own wall,
      // so it gets a step for that; nobody is asked for a photo while photos are off.
      const steps: (ChecklistStep | false)[] = [
        { id: "approved", done: live },
        { id: "first_item", done: own.length > 0 },
        wallSettings.mediaEnabled && {
          id: "item_photo",
          done: own.some((item) => item.mediaKey !== null),
        },
        wallSettings.ownStockEnabled &&
          kind === "gives_for_free" && {
            id: "own_stock",
            done: own.some((item) => item.ownEver > 0),
          },
        { id: "first_handover", done: own.some((item) => item.redeemed > 0) },
      ];
      const role = roleFrom(place.role);
      return {
        id: place.id,
        name: place.name ?? "",
        role,
        can: permissionsFor(role, business, wallSettings.ownStockEnabled),
        kind,
        logoUrl: ownLogoUrl(place),
        storeNumber: place.storeNumber || null,
        checklist: business.checklistEnabled
          ? steps.filter((step) => step !== false)
          : [],
        // What givers paid for that nobody can claim until payouts are set up.
        heldForPayout:
          needAccount && !place.payoutsReady
            ? own.reduce((sum, item) => sum + item.paidWaiting, 0)
            : 0,
        live,
        pickup: storedPickup(place.pickup),
        items: own.map(
          ({
            signupId: _,
            mediaKey,
            mediaType,
            ownEver: __,
            paidWaiting,
            ...item
          }) => {
            const media = itemMedia(mediaKey, mediaType);
            return {
              ...item,
              heldForPayout:
                needAccount && !place.payoutsReady ? paidWaiting : 0,
              coverLeftToday: left.get(item.id) ?? null,
              // The business's own address for it, which needs its session and
              // works before approval. The end changes with the file.
              media: media && {
                kind: media.kind,
                url: `/business/items/${item.id}/media?v=${(mediaKey ?? "").slice(0, 8)}`,
              },
            };
          },
        ),
        holds: holds
          .filter((hold) => hold.signupId === place.id)
          .map((hold) => ({
            id: hold.id,
            itemId: hold.itemId,
            ...approvalOf(hold, wallSettings.approvalMinutes, now),
            expiresAt: (hold.heldUntil ?? new Date()).toISOString(),
            claimedAt: hold.claimedAt?.toISOString() ?? null,
            pickupAt: hold.pickupAt?.toISOString() ?? null,
            claimer: claimerOf(hold),
            offerUntil: latestOffer(
              wallSettings,
              place.pickup,
              hold.claimedAt,
              now,
            ).toISOString(),
          })),
        approval:
          wallSettings.approvalEnabled && place.pickupApproval === "manual"
            ? ("manual" as const)
            : ("auto" as const),
        approvalAllowed: wallSettings.approvalEnabled,
        handedOver: handed
          .filter((one) => one.signupId === place.id)
          .slice(0, HANDED_SHOWN)
          .map((one) => ({
            id: one.id,
            itemName: one.itemName,
            claimedAt: one.claimedAt?.toISOString() ?? null,
            handedAt: (one.redeemedAt ?? new Date()).toISOString(),
            claimer: claimerOf(one),
            thanks: thanksText(
              thanked.find((said) => said.unitId === one.id)?.message ?? "",
            ),
          })),
      };
    }),
  };
  return c.json(body);
});

// The latest time a business may suggest for a pickup: the end of its pickup
// for the day, or a day after the claim when it gave no end.
function latestOffer(
  wall: { pickupTimesEnforced: boolean },
  pickup: unknown,
  claimedAt: Date | null,
  now: Date,
): Date {
  const closes = wall.pickupTimesEnforced
    ? pickupClosesAt(storedPickup(pickup), now)
    : null;
  return closes?.at ?? new Date((claimedAt ?? now).getTime() + 86_400_000);
}

// Whether the business confirms each pickup itself. While it does not, every
// claim inside its pickup times is confirmed at once.
businessRoutes.put(
  "/walls/:wallId/approval",
  requireWall,
  allow("pickup"),
  async (c) => {
    const parsed = ApprovalModeInputSchema.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const { wall } = await readAppSettings(c.env.DATABASE_URL);
    if (!wall.approvalEnabled) return c.json({ error: "approval_off" }, 403);
    await getDb(c.env.DATABASE_URL)
      .update(signups)
      .set({ pickupApproval: parsed.data.mode })
      .where(eq(signups.id, c.req.param("wallId")));
    return c.json({ ok: true });
  },
);

// What the business answers a claim with: it confirms it, suggests another
// time, or offers another item from its menu. The person is told, and a
// suggestion waits for them to say yes. Anyone who works the counter may.
businessRoutes.post("/walls/:wallId/holds/:unitId", requireWall, async (c) => {
  const wallId = c.req.param("wallId");
  const unitId = c.req.param("unitId");
  if (!UUID.test(unitId)) return c.json({ error: "not_found" }, 404);
  const parsed = HoldResponseSchema.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
  const { wall } = await readAppSettings(c.env.DATABASE_URL);
  if (!wall.approvalEnabled) return c.json({ error: "approval_off" }, 403);
  const db = getDb(c.env.DATABASE_URL);
  const [hold] = await db
    .select({
      itemId: wallUnits.itemId,
      itemName: wallItems.name,
      heldBy: wallUnits.heldBy,
      heldUntil: wallUnits.heldUntil,
      claimedAt: wallUnits.claimedAt,
      pickup: signups.pickup,
      businessName: signups.organizationName,
    })
    .from(wallUnits)
    .innerJoin(wallItems, eq(wallItems.id, wallUnits.itemId))
    .innerJoin(signups, eq(signups.id, wallItems.signupId))
    .where(
      and(eq(wallUnits.id, unitId), eq(wallItems.signupId, wallId), unitIsHeld),
    )
    .limit(1);
  if (!hold) return c.json({ error: "not_found" }, 404);
  const business = hold.businessName ?? "The business";
  const pickup = storedPickup(hold.pickup);
  const now = new Date();
  let change: Partial<typeof wallUnits.$inferInsert>;
  let message: { title: string; body: string };
  const answer = parsed.data;
  if (answer.action === "approve") {
    change = { approval: "approved", offerPickupAt: null, offerItemId: null };
    message = {
      title: "Your pickup is confirmed",
      body: `${business} confirmed your ${hold.itemName}.`,
    };
  } else if (answer.action === "time") {
    const at = new Date(answer.pickupAt);
    const latest = latestOffer(wall, hold.pickup, hold.claimedAt, now);
    if (at.getTime() < now.getTime() - 60_000 || at > latest) {
      return c.json(
        { error: "pickup_time_out_of_range", until: latest.toISOString() },
        400,
      );
    }
    // Held through the suggested time, so it is not lost while they decide.
    change = {
      approval: "offer",
      approvalAt: now,
      offerPickupAt: at,
      offerItemId: null,
      heldUntil: new Date(
        Math.min(
          Math.max(
            at.getTime() + wall.pickupTimeGraceMinutes * 60_000,
            hold.heldUntil?.getTime() ?? 0,
          ),
          Math.max(latest.getTime(), hold.heldUntil?.getTime() ?? 0),
        ),
      ),
    };
    const clock = clockIn(pickup?.timeZone, at);
    message = {
      title: `${business} suggested another time`,
      body: `${hold.itemName}${clock ? `: around ${clock}` : ""}. Open your ticket to say yes, or let it go.`,
    };
  } else {
    const [other] = await db
      .select({ id: wallItems.id, name: wallItems.name })
      .from(wallItems)
      .where(
        and(
          eq(wallItems.id, answer.itemId),
          eq(wallItems.signupId, wallId),
          eq(wallItems.active, true),
          isNull(wallItems.archivedAt),
          ne(wallItems.id, hold.itemId),
        ),
      )
      .limit(1);
    if (!other) return c.json({ error: "item_not_found" }, 404);
    change = {
      approval: "offer",
      approvalAt: now,
      offerPickupAt: null,
      offerItemId: other.id,
    };
    message = {
      title: `${business} offered something else`,
      body: `${other.name} in place of ${hold.itemName}. Open your ticket to say yes, or let it go.`,
    };
  }
  const [saved] = await db
    .update(wallUnits)
    .set(change)
    .where(and(eq(wallUnits.id, unitId), unitIsHeld))
    .returning({ id: wallUnits.id });
  if (!saved) return c.json({ error: "not_found" }, 404);
  // A guest has no phone to tell; they see it on their ticket.
  await afterResponse(
    c,
    pushToUsers(c.env, "pickupToClaimer", [hold.heldBy], {
      ...message,
      url: "/tickets",
    }),
  );
  return c.json({ ok: true });
});

// Sets when the business hands items over: a rule for each day of the week.
businessRoutes.put(
  "/walls/:wallId/pickup",
  requireWall,
  allow("pickup"),
  async (c) => {
    const parsed = PickupSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const pickup = parsed.data;
    if (pickup.timeZone) {
      try {
        new Intl.DateTimeFormat("en-US", { timeZone: pickup.timeZone });
      } catch {
        return c.json({ error: "invalid_request" }, 400);
      }
    }
    await getDb(c.env.DATABASE_URL)
      .update(signups)
      .set({ pickup })
      .where(eq(signups.id, c.req.param("wallId")));
    return c.json({ ok: true });
  },
);

// What the business calls this location, shown on a ticket with its logo.
businessRoutes.put(
  "/walls/:wallId/store-number",
  requireWall,
  allow("logo"),
  async (c) => {
    const parsed = StoreNumberInputSchema.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    await getDb(c.env.DATABASE_URL)
      .update(signups)
      .set({ storeNumber: parsed.data.storeNumber || null })
      .where(eq(signups.id, c.req.param("wallId")));
    return c.json({ ok: true });
  },
);

// Back to "any time we are open".
businessRoutes.delete(
  "/walls/:wallId/pickup",
  requireWall,
  allow("pickup"),
  async (c) => {
    await getDb(c.env.DATABASE_URL)
      .update(signups)
      .set({ pickup: null })
      .where(eq(signups.id, c.req.param("wallId")));
    return c.body(null, 204);
  },
);

async function readItemInput(c: { req: { json: () => Promise<unknown> } }) {
  return WallItemInputSchema.safeParse(await c.req.json().catch(() => null));
}

businessRoutes.post(
  "/walls/:wallId/items",
  requireWall,
  allow("items"),
  async (c) => {
    const parsed = await readItemInput(c);
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const { wall } = await readAppSettings(c.env.DATABASE_URL);
    if (parsed.data.priceCents > wall.maxItemCents) {
      return c.json(
        { error: "price_too_high", maxCents: wall.maxItemCents },
        422,
      );
    }
    const wallId = c.req.param("wallId");
    const db = getDb(c.env.DATABASE_URL);
    const [count] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(wallItems)
      .where(and(eq(wallItems.signupId, wallId), isNull(wallItems.archivedAt)));
    if ((count?.n ?? 0) >= wall.maxItems) {
      return c.json({ error: "too_many_items", max: wall.maxItems }, 422);
    }
    const [item] = await db
      .insert(wallItems)
      .values({
        signupId: wallId,
        name: parsed.data.name,
        description: parsed.data.description || null,
        priceCents: parsed.data.priceCents,
        active: parsed.data.active,
        coverLimitPerDay: parsed.data.coverLimitPerDay ?? null,
      })
      .returning({ id: wallItems.id });
    return c.json({ id: item?.id }, 201);
  },
);

// Changes the name, words, price or pause switch. Items already covered keep the
// price their giver paid; the new price applies to what is covered next.
businessRoutes.put("/items/:itemId", requireItem, allow("items"), async (c) => {
  const parsed = await readItemInput(c);
  if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
  const { wall } = await readAppSettings(c.env.DATABASE_URL);
  if (parsed.data.priceCents > wall.maxItemCents) {
    return c.json(
      { error: "price_too_high", maxCents: wall.maxItemCents },
      422,
    );
  }
  await getDb(c.env.DATABASE_URL)
    .update(wallItems)
    .set({
      name: parsed.data.name,
      description: parsed.data.description || null,
      priceCents: parsed.data.priceCents,
      active: parsed.data.active,
      // Saved by the business, so the price, even none, is now its own.
      pricePending: false,
      // Left out means leave it as it is.
      ...(parsed.data.coverLimitPerDay === undefined
        ? {}
        : { coverLimitPerDay: parsed.data.coverLimitPerDay }),
    })
    .where(eq(wallItems.id, c.var.item.id));
  return c.json({ ok: true });
});

// Takes an item off the wall. Refused while a giver's money is waiting on it: the
// business pauses it instead, and it leaves the wall when the last one is claimed.
businessRoutes.delete(
  "/items/:itemId",
  requireItem,
  allow("items"),
  async (c) => {
    const db = getDb(c.env.DATABASE_URL);
    const itemId = c.var.item.id;
    const [paid] = await db
      .select({ id: wallUnits.id })
      .from(wallUnits)
      .where(
        and(
          eq(wallUnits.itemId, itemId),
          isNotNull(wallUnits.giftId),
          inArray(wallUnits.status, ["available", "held"]),
        ),
      )
      .limit(1);
    if (paid) return c.json({ error: "has_covered_items" }, 409);
    await db
      .update(wallUnits)
      .set({ status: "void" })
      .where(and(eq(wallUnits.itemId, itemId), unitIsWaiting));
    await db
      .update(wallItems)
      .set({
        archivedAt: new Date(),
        active: false,
        mediaKey: null,
        mediaType: null,
      })
      .where(eq(wallItems.id, itemId));
    await forgetFile(c.env.MEDIA, c.var.item.mediaKey);
    return c.body(null, 204);
  },
);

// Removes a file nobody points at any more. Failing leaves an orphan in the bucket,
// which costs a little storage and shows to nobody, so it never fails the request.
export async function forgetFile(
  bucket: R2Bucket | undefined,
  key: string | null,
) {
  if (!bucket || !key) return;
  await bucket.delete(key).catch(() => logger.warn("media_delete_failed"));
}

// The first bytes of each kind of file we take. What the phone says the file is
// counts for nothing on its own.
export function looksLike(type: WallMediaType, bytes: Uint8Array): boolean {
  const at = (offset: number, text: string) =>
    [...text].every((ch, i) => bytes[offset + i] === ch.charCodeAt(0));
  switch (type) {
    case "image/jpeg":
      return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    case "image/png":
      return bytes[0] === 0x89 && at(1, "PNG");
    case "image/webp":
      return at(0, "RIFF") && at(8, "WEBP");
    default:
      // MP4 and QuickTime both start with a box named "ftyp".
      return at(4, "ftyp");
  }
}

businessRoutes.get("/walls/:wallId/logo", requireOwnBusiness, async (c) => {
  const [row] = await getDb(c.env.DATABASE_URL)
    .select({
      data: signups.logoData,
      key: signups.logoKey,
      type: signups.logoType,
    })
    .from(signups)
    .where(eq(signups.id, c.req.param("wallId")))
    .limit(1);
  const logo = await logoBytes(c.env, row);
  if (!logo) return c.json({ error: "not_found" }, 404);
  return c.body(
    logo.bytes,
    200,
    logoHeaders(logo.type, "private, max-age=86400"),
  );
});

// Adds or replaces the business's logo. The picture is the request body and its
// kind is the Content-Type header. It is public as soon as the business is.
businessRoutes.put(
  "/walls/:wallId/logo",
  requireOwnBusiness,
  allow("logo"),
  async (c) => {
    const bucket = c.env.MEDIA;
    const { business } = await readAppSettings(c.env.DATABASE_URL);
    if (!bucket || !business.logoUploadEnabled) {
      return c.json({ error: "media_off" }, 503);
    }
    const type = LogoTypeSchema.safeParse(
      (c.req.header("content-type") ?? "").split(";")[0]?.trim().toLowerCase(),
    ).data;
    if (!type) return c.json({ error: "media_type_not_allowed" }, 415);
    const maxBytes = business.maxLogoMb * 1024 * 1024;
    const tooBig = () =>
      c.json({ error: "media_too_big", maxBytes, kind: "photo" }, 413);
    if (Number(c.req.header("content-length") ?? 0) > maxBytes) return tooBig();
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    if (bytes.byteLength > maxBytes) return tooBig();
    if (bytes.byteLength < 16 || !looksLike(type, bytes)) {
      return c.json({ error: "media_type_not_allowed" }, 415);
    }

    const wallId = c.req.param("wallId");
    const db = getDb(c.env.DATABASE_URL);
    const [before] = await db
      .select({ key: signups.logoKey })
      .from(signups)
      .where(eq(signups.id, wallId))
      .limit(1);
    const key = crypto.randomUUID();
    await bucket.put(key, bytes, { httpMetadata: { contentType: type } });
    await db
      .update(signups)
      .set({ logoKey: key, logoType: type, logoData: null })
      .where(eq(signups.id, wallId));
    await forgetFile(bucket, before?.key ?? null);
    return c.json({
      logoUrl: ownLogoUrl({ id: wallId, logoType: type, logoKey: key }),
    });
  },
);

businessRoutes.delete(
  "/walls/:wallId/logo",
  requireOwnBusiness,
  allow("logo"),
  async (c) => {
    const wallId = c.req.param("wallId");
    const db = getDb(c.env.DATABASE_URL);
    const [before] = await db
      .select({ key: signups.logoKey })
      .from(signups)
      .where(eq(signups.id, wallId))
      .limit(1);
    await db
      .update(signups)
      .set({ logoKey: null, logoType: null, logoData: null })
      .where(eq(signups.id, wallId));
    await forgetFile(c.env.MEDIA, before?.key ?? null);
    return c.body(null, 204);
  },
);

// Adds or replaces the item's photo or video. The file is the request body and its
// kind is the Content-Type header.
businessRoutes.put(
  "/items/:itemId/media",
  requireItem,
  allow("items"),
  async (c) => {
    const bucket = c.env.MEDIA;
    const { wall } = await readAppSettings(c.env.DATABASE_URL);
    if (!bucket || !wall.mediaEnabled)
      return c.json({ error: "media_off" }, 503);

    const type = (c.req.header("content-type") ?? "")
      .split(";")[0]
      ?.trim()
      .toLowerCase() as WallMediaType;
    const kind = WALL_MEDIA_TYPES[type];
    if (!kind) return c.json({ error: "media_type_not_allowed" }, 415);
    const maxBytes =
      (kind === "photo" ? wall.maxPhotoMb : wall.maxVideoMb) * 1024 * 1024;
    const tooBig = () =>
      c.json({ error: "media_too_big", maxBytes, kind }, 413);
    if (Number(c.req.header("content-length") ?? 0) > maxBytes) return tooBig();

    const bytes = new Uint8Array(await c.req.arrayBuffer());
    if (bytes.byteLength > maxBytes) return tooBig();
    if (bytes.byteLength < 16 || !looksLike(type, bytes)) {
      return c.json({ error: "media_type_not_allowed" }, 415);
    }

    const key = crypto.randomUUID();
    await bucket.put(key, bytes, { httpMetadata: { contentType: type } });
    await getDb(c.env.DATABASE_URL)
      .update(wallItems)
      .set({ mediaKey: key, mediaType: type })
      .where(eq(wallItems.id, c.var.item.id));
    await forgetFile(bucket, c.var.item.mediaKey);
    return c.json({ media: itemMedia(key, type) });
  },
);

// The item's photo or video for the business itself. The public address only
// works once the business is approved; this one lets it see what it added while
// it waits, and shows it to nobody else.
businessRoutes.get("/items/:itemId/media", requireItem, async (c) => {
  const { mediaKey, mediaType } = c.var.item;
  if (!mediaKey || !mediaType) return c.json({ error: "not_found" }, 404);
  return serveMedia(c, mediaKey, mediaType, "private, max-age=3600");
});

businessRoutes.delete(
  "/items/:itemId/media",
  requireItem,
  allow("items"),
  async (c) => {
    await getDb(c.env.DATABASE_URL)
      .update(wallItems)
      .set({ mediaKey: null, mediaType: null })
      .where(eq(wallItems.id, c.var.item.id));
    await forgetFile(c.env.MEDIA, c.var.item.mediaKey);
    return c.body(null, 204);
  },
);

// Sets how many of an item the business itself has put up. Items covered by
// givers are separate and are never touched here.
businessRoutes.put(
  "/items/:itemId/stock",
  requireItem,
  allow("stock"),
  async (c) => {
    const parsed = WallStockInputSchema.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const { wall } = await readAppSettings(c.env.DATABASE_URL);
    if (parsed.data.count > wall.maxOwnStock) {
      return c.json({ error: "too_many", max: wall.maxOwnStock }, 422);
    }
    const db = getDb(c.env.DATABASE_URL);
    const itemId = c.var.item.id;
    const own = and(
      eq(wallUnits.itemId, itemId),
      isNull(wallUnits.giftId),
      unitIsWaiting,
    );
    const [now] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(wallUnits)
      .where(own);
    const change = parsed.data.count - (now?.n ?? 0);
    if (change > 0) {
      await db
        .insert(wallUnits)
        .values(Array.from({ length: change }, () => ({ itemId })));
    } else if (change < 0) {
      await db
        .update(wallUnits)
        .set({ status: "void", heldBy: null, heldUntil: null, code: null })
        .where(
          sql`${wallUnits.id} in (
          select u.id from wall_units u
          where u.item_id = ${itemId} and u.gift_id is null
            and (u.status = 'available' or (u.status = 'held' and u.held_until < now()))
          order by u.created_at desc
          limit ${-change}
          for update skip locked
        )`,
        );
    }
    return c.json({ ok: true });
  },
);

// The person shows the code on their phone; the business types it in and hands the
// item over. A code works once, at this business only, until its hold runs out.
businessRoutes.post("/walls/:wallId/redeem", requireWall, async (c) => {
  const parsed = RedeemTicketInputSchema.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
  const wallId = c.req.param("wallId");
  const db = getDb(c.env.DATABASE_URL);
  const [unit] = await db
    .select({
      id: wallUnits.id,
      itemName: wallItems.name,
      substitute: sql<
        string | null
      >`(select name from wall_items where id = ${wallUnits.substituteItemId})`,
      live: sql<boolean>`${wallUnits.heldUntil} >= now()`,
      giverId: gifts.userId,
      businessName: signups.organizationName,
    })
    .from(wallUnits)
    .innerJoin(wallItems, eq(wallItems.id, wallUnits.itemId))
    .innerJoin(signups, eq(signups.id, wallItems.signupId))
    .leftJoin(gifts, eq(gifts.id, wallUnits.giftId))
    .where(
      and(
        eq(wallItems.signupId, wallId),
        eq(wallUnits.code, parsed.data.code),
        eq(wallUnits.status, "held"),
      ),
    )
    .orderBy(sql`${wallUnits.heldUntil} desc`)
    .limit(1);
  if (!unit) return c.json({ error: "code_not_found" }, 404);
  if (!unit.live) return c.json({ error: "code_expired" }, 410);
  const [done] = await db
    .update(wallUnits)
    .set({ status: "redeemed", redeemedAt: new Date() })
    .where(and(eq(wallUnits.id, unit.id), unitIsHeld))
    .returning({ id: wallUnits.id });
  if (!done) return c.json({ error: "code_expired" }, 410);
  // Pay the business for it, once the counter has its answer.
  const { business } = await readAppSettings(c.env.DATABASE_URL);
  await afterResponse(c, payOut(c.env, wallId, business.payoutsEnabled));
  // Tell the giver their gift reached someone. It never says who.
  await afterResponse(
    c,
    pushToUsers(c.env, "pickedUpToGiver", [unit.giverId], {
      title: "Your gift was picked up",
      body: `Someone just picked up the ${unit.itemName} you covered${
        unit.businessName ? ` at ${unit.businessName}` : ""
      }.`,
      url: "/account",
    }),
  );
  // What to hand over: the item they agreed to take instead, when there is one.
  return c.json({ itemName: unit.substitute ?? unit.itemName });
});

// The people who work at a business, and those invited who have not joined yet.
async function staffOf(
  databaseUrl: string,
  wallId: string,
  viewerId: string,
): Promise<StaffResponse> {
  const db = getDb(databaseUrl);
  const [members, invites] = await Promise.all([
    db
      .select({
        userId: users.id,
        email: users.email,
        name: users.name,
        role: wallManagers.role,
      })
      .from(wallManagers)
      .innerJoin(users, eq(users.id, wallManagers.userId))
      .where(eq(wallManagers.signupId, wallId))
      .orderBy(asc(users.email)),
    db
      .select({
        id: wallInvites.id,
        email: wallInvites.email,
        role: wallInvites.role,
        expiresAt: wallInvites.expiresAt,
      })
      .from(wallInvites)
      .where(
        and(
          eq(wallInvites.signupId, wallId),
          isNull(wallInvites.usedAt),
          gt(wallInvites.expiresAt, new Date()),
        ),
      )
      .orderBy(asc(wallInvites.email)),
  ]);
  return {
    members: members.map((row) => ({
      ...row,
      role: roleFrom(row.role),
      you: row.userId === viewerId,
    })),
    invites: invites.map((row) => ({
      ...row,
      role: roleFrom(row.role),
      expiresAt: row.expiresAt.toISOString(),
    })),
  };
}

// True when taking this person's admin role away would leave nobody running the
// business.
async function isLastAdmin(
  databaseUrl: string,
  wallId: string,
  userId: string,
) {
  const admins = await getDb(databaseUrl)
    .select({ userId: wallManagers.userId })
    .from(wallManagers)
    .where(
      and(eq(wallManagers.signupId, wallId), eq(wallManagers.role, "admin")),
    );
  return admins.length === 1 && admins[0]?.userId === userId;
}

businessRoutes.get(
  "/walls/:wallId/team",
  requireWall,
  allow("team"),
  async (c) =>
    c.json(
      await staffOf(c.env.DATABASE_URL, c.req.param("wallId"), c.var.user.id),
    ),
);

// Adds someone to the team. The business's admin vouches that the address is
// their colleague's. A person with an account works here at once; anyone else is
// emailed a one-time code, and the code never comes back to the business.
businessRoutes.post(
  "/walls/:wallId/team",
  requireWall,
  allow("team"),
  async (c) => {
    const parsed = StaffAddInputSchema.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const wallId = c.req.param("wallId");
    const { email, role } = parsed.data;
    const db = getDb(c.env.DATABASE_URL);
    const [person] = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.email, email), isNull(users.hiddenAt)))
      .limit(1);
    let outcome: StaffAddResponse["outcome"] = "added";
    if (person) {
      // Someone already on the team keeps the role they have.
      await db
        .insert(wallManagers)
        .values({ signupId: wallId, userId: person.id, role })
        .onConflictDoNothing();
    } else {
      const [place] = await db
        .select({ approvedAt: signups.approvedAt })
        .from(signups)
        .where(eq(signups.id, wallId))
        .limit(1);
      const { emailed } = await createInvite(c.env, {
        signupId: wallId,
        email,
        send: true,
        approved: Boolean(place?.approvedAt),
        role,
      });
      outcome = emailed ? "invited" : "invite_not_sent";
    }
    logger.info("team_member_added", { role, outcome });
    const body: StaffAddResponse = {
      ...(await staffOf(c.env.DATABASE_URL, wallId, c.var.user.id)),
      outcome,
    };
    return c.json(body);
  },
);

businessRoutes.put(
  "/walls/:wallId/team/:userId",
  requireWall,
  allow("team"),
  async (c) => {
    const parsed = StaffRoleInputSchema.safeParse(
      await c.req.json().catch(() => null),
    );
    const userId = c.req.param("userId");
    if (!parsed.success || !UUID.test(userId)) {
      return c.json({ error: "invalid_request" }, 400);
    }
    const wallId = c.req.param("wallId");
    if (
      parsed.data.role !== "admin" &&
      (await isLastAdmin(c.env.DATABASE_URL, wallId, userId))
    ) {
      return c.json({ error: "last_admin" }, 409);
    }
    const changed = await getDb(c.env.DATABASE_URL)
      .update(wallManagers)
      .set({ role: parsed.data.role })
      .where(
        and(eq(wallManagers.signupId, wallId), eq(wallManagers.userId, userId)),
      )
      .returning({ userId: wallManagers.userId });
    if (changed.length === 0) return c.json({ error: "not_found" }, 404);
    return c.json(await staffOf(c.env.DATABASE_URL, wallId, c.var.user.id));
  },
);

businessRoutes.delete(
  "/walls/:wallId/team/:userId",
  requireWall,
  allow("team"),
  async (c) => {
    const userId = c.req.param("userId");
    const wallId = c.req.param("wallId");
    if (!UUID.test(userId)) return c.json({ error: "not_found" }, 404);
    if (await isLastAdmin(c.env.DATABASE_URL, wallId, userId)) {
      return c.json({ error: "last_admin" }, 409);
    }
    await getDb(c.env.DATABASE_URL)
      .delete(wallManagers)
      .where(
        and(eq(wallManagers.signupId, wallId), eq(wallManagers.userId, userId)),
      );
    return c.json(await staffOf(c.env.DATABASE_URL, wallId, c.var.user.id));
  },
);

businessRoutes.delete(
  "/walls/:wallId/invites/:inviteId",
  requireWall,
  allow("team"),
  async (c) => {
    const inviteId = c.req.param("inviteId");
    const wallId = c.req.param("wallId");
    if (!UUID.test(inviteId)) return c.json({ error: "not_found" }, 404);
    await getDb(c.env.DATABASE_URL)
      .delete(wallInvites)
      .where(
        and(eq(wallInvites.id, inviteId), eq(wallInvites.signupId, wallId)),
      );
    return c.json(await staffOf(c.env.DATABASE_URL, wallId, c.var.user.id));
  },
);

// What neighbors have paid for on this wall, at each item's menu price. Items the
// business put up itself are not money and are left out.
businessRoutes.get(
  "/walls/:wallId/payments",
  requireWall,
  allow("payments"),
  async (c) => {
    const wallId = c.req.param("wallId");
    const db = getDb(c.env.DATABASE_URL);
    const { business } = await readAppSettings(c.env.DATABASE_URL);
    // Opening this screen is also when anything still owed is tried again.
    const account = {
      ...(await payoutAccount(c.env, wallId, business.payoutsEnabled)),
      canDisconnect: false,
    };
    account.canDisconnect =
      business.payoutDisconnectEnabled &&
      (account.status === "ready" || account.status === "pending");
    if (account.status === "ready") {
      await payOut(c.env, wallId, business.payoutsEnabled);
    }
    // What the giver paid for one, which may not be today's price.
    // One an admin covered from gifts of money carries its own amount.
    const each = sql<number>`coalesce(${wallUnits.payCents}, ${gifts.giftCents} / ${gifts.quantity})::int`;
    const paidFor = and(
      eq(wallItems.signupId, wallId),
      isNotNull(wallUnits.giftId),
      inArray(wallUnits.status, ["available", "held", "redeemed"]),
    );
    const when = sql<Date>`coalesce(${wallUnits.redeemedAt}, ${gifts.paidAt}, ${wallUnits.createdAt})`;
    const [[totals], rows] = await Promise.all([
      db
        .select({
          handedOver: sql<number>`coalesce(sum(${each}) filter (where ${wallUnits.status} = 'redeemed'), 0)::int`,
          waiting: sql<number>`coalesce(sum(${each}) filter (where ${wallUnits.status} <> 'redeemed'), 0)::int`,
          paidOut: sql<number>`coalesce(sum(${wallUnits.transferCents}), 0)::int`,
        })
        .from(wallUnits)
        .innerJoin(wallItems, eq(wallItems.id, wallUnits.itemId))
        .innerJoin(gifts, eq(gifts.id, wallUnits.giftId))
        .where(paidFor),
      db
        .select({
          id: wallUnits.id,
          itemName: wallItems.name,
          amountCents: each,
          status: wallUnits.status,
          transferId: wallUnits.transferId,
          giverId: gifts.userId,
          held: sql<boolean>`${unitIsHeld}`,
          at: sql<string>`to_char(${when} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`,
        })
        .from(wallUnits)
        .innerJoin(wallItems, eq(wallItems.id, wallUnits.itemId))
        .innerJoin(gifts, eq(gifts.id, wallUnits.giftId))
        .where(paidFor)
        .orderBy(desc(when))
        .limit(50),
    ]);
    const giverOf = business.giverDetailsShown
      ? await giversById(
          db,
          rows.flatMap((row) => (row.giverId ? [row.giverId] : [])),
        )
      : new Map<string, Giver>();
    const body: WallPaymentsResponse = {
      account,
      handedOverCents: totals?.handedOver ?? 0,
      waitingCents: totals?.waiting ?? 0,
      paidOutCents: totals?.paidOut ?? 0,
      recent: rows.map((row) => ({
        id: row.id,
        itemName: row.itemName,
        amountCents: row.amountCents ?? 0,
        status: row.transferId
          ? "paid_out"
          : row.status === "redeemed"
            ? "handed_over"
            : row.held
              ? "held"
              : "waiting",
        at: row.at,
        giver: (row.giverId && giverOf.get(row.giverId)) || null,
      })),
    };
    return c.json(body);
  },
);

// Where the business goes to give or change its bank details: Stripe's own pages.
// Refused while payouts are off, or when Stripe will not make the account, which
// the screen says in plain words.
// Disconnects the payout account, after sending anything already owed to it.
businessRoutes.delete(
  "/walls/:wallId/payout-account",
  requireWall,
  allow("payments"),
  async (c) => {
    const { business } = await readAppSettings(c.env.DATABASE_URL);
    if (
      !business.payoutsEnabled ||
      !business.payoutDisconnectEnabled ||
      !stripeReady(c.env)
    ) {
      return c.json({ error: "payouts_not_available" }, 503);
    }
    const done = await disconnectPayoutAccount(c.env, c.req.param("wallId"));
    return done ? c.json({ ok: true }) : c.json({ error: "not_found" }, 404);
  },
);

const SITE = "https://coverdit.org";
businessRoutes.post(
  "/walls/:wallId/payout-account",
  requireWall,
  allow("payments"),
  async (c) => {
    const { business } = await readAppSettings(c.env.DATABASE_URL);
    if (!business.payoutsEnabled || !stripeReady(c.env)) {
      return c.json({ error: "payouts_not_available" }, 503);
    }
    try {
      const url = await payoutLink(c.env, c.req.param("wallId"), SITE);
      if (!url) return c.json({ error: "not_found" }, 404);
      const body: PayoutLinkResponse = { url };
      return c.json(body);
    } catch (err) {
      // Most often: Connect is not switched on for Coverdit's Stripe account.
      logger.warn("payout_link_not_made", {
        reason:
          (err as { code?: string; type?: string })?.code ??
          (err as { type?: string })?.type ??
          "unknown",
      });
      return c.json({ error: "payouts_not_available" }, 503);
    }
  },
);
