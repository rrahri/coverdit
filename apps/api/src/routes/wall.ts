import {
  type ApprovalState,
  GUEST_HEADER,
  type ItemInterestResponse,
  type PickedUpResponse,
  type Pickup,
  type PickupOffer,
  PickupSchema,
  PickupTimeInputSchema,
  TICKET_CODE_LENGTH,
  ThanksInputSchema,
  ThanksKeySchema,
  type Ticket,
  type TicketsResponse,
  WALL_MEDIA_TYPES,
  type WallItemMedia,
  type WallMediaType,
  type WallResponse,
  pickupClosesAt,
  pickupLines,
  pickupOpenAt,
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
  sql,
} from "drizzle-orm";
import { type Context, Hono, type MiddlewareHandler } from "hono";
import { getDb } from "../db/client";
import {
  gifts,
  itemInterest,
  itemInterestGuests,
  signups,
  thanks,
  wallItems,
  wallUnits,
} from "../db/schema";
import type { Env } from "../env";
import { emailBusiness } from "../lib/businessMail";
import { coverLeft, coveredToday } from "../lib/coverLimit";
import { businessClaimed } from "../lib/emails/businessNotice";
import { sha256Hex } from "../lib/passwords";
import { stripeReady } from "../lib/payouts";
import { afterResponse, pushToManagers, pushToUsers } from "../lib/push";
import { currentUser, seesTests } from "../lib/userAuth";
import { readAppSettings } from "./appConfig";
import { listCacheControl } from "./siteSettings";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// A unit is waiting if nobody holds it, or if the hold on it has run out. Nothing
// sweeps expired holds; every query that counts or claims uses this instead.
export const unitIsWaiting = sql`(${wallUnits.status} = 'available' or (${wallUnits.status} = 'held' and ${wallUnits.heldUntil} < now()))`;
export const unitIsHeld = sql`(${wallUnits.status} = 'held' and ${wallUnits.heldUntil} >= now())`;

// A business that is up: approved by an admin and not put away. That includes
// one marked as a test, which only testers are shown.
const isLiveBusiness = and(
  eq(signups.kind, "organization"),
  isNotNull(signups.approvedAt),
  isNull(signups.hiddenAt),
);
// A business the public may see.
export const isPublicBusiness = and(isLiveBusiness, eq(signups.isTest, false));
// A test business says so in its name wherever a tester is shown it, so the
// app and the website need nothing of their own to tell it apart.
export const nameOf = (name: string | null, isTest: boolean) =>
  `${name ?? ""}${isTest && name ? " (test)" : ""}`;
// A list that differs for a tester is never kept for anyone else.
export async function listCache(
  c: Context<{ Bindings: Env }>,
  tester: boolean,
) {
  c.header("Vary", "Authorization");
  c.header(
    "Cache-Control",
    tester ? "private, no-store" : await listCacheControl(c.env.DATABASE_URL),
  );
}
// What this viewer may see: ask `seesTests` who they are first.
export const businessFor = (tester: boolean) =>
  tester ? isLiveBusiness : isPublicBusiness;

// Where the app finds an item's photo or video. Null when it has none.
export function itemMedia(
  key: string | null,
  type: string | null,
): WallItemMedia | null {
  const kind = WALL_MEDIA_TYPES[type as WallMediaType];
  return key && kind ? { kind, url: `/wall/media/${key}` } : null;
}

// How many people asked for an item while it had no price: accounts, and
// phones or browsers with none. For a query on `wall_items`.
export const interestCount = sql<number>`((select count(*) from item_interest x where x.item_id = wall_items.id) + (select count(*) from item_interest_guests g where g.item_id = wall_items.id))::int`;
// The guest a request says it is, as the hash that is kept, or null.
const guestOf = async (c: {
  req: { header: (name: string) => string | undefined };
}) => {
  const guest = c.req.header(GUEST_HEADER) ?? "";
  return /^[\w-]{32,100}$/.test(guest) ? sha256Hex(`guest:${guest}`) : null;
};

// A unit somebody paid for: a giver, or an admin from gifts of money. The
// business is owed for it at hand-over, unlike one it put up itself.
export const unitIsPaid = sql`(${wallUnits.giftId} is not null or ${wallUnits.payCents} is not null)`;
// Whether paid items wait for the business's payout account: the admin's
// switch, and only while payouts exist at all.
export async function claimsNeedAccount(env: Env): Promise<boolean> {
  const { wall, business } = await readAppSettings(env.DATABASE_URL);
  return (
    wall.claimNeedsPayoutAccount && business.payoutsEnabled && stripeReady(env)
  );
}

// How many items can be claimed on each wall, by business id. With
// `needAccount`, what givers paid for at a business with no payout account
// yet is left out.
export async function waitingByBusiness(
  databaseUrl: string,
  needAccount = false,
) {
  const rows = await getDb(databaseUrl)
    .select({
      signupId: wallItems.signupId,
      count: sql<number>`count(*)::int`,
    })
    .from(wallUnits)
    .innerJoin(wallItems, eq(wallItems.id, wallUnits.itemId))
    .innerJoin(signups, eq(signups.id, wallItems.signupId))
    .where(
      and(
        isNull(wallItems.archivedAt),
        unitIsWaiting,
        needAccount
          ? sql`(not ${unitIsPaid} or ${signups.stripePayoutsReady})`
          : undefined,
      ),
    )
    .groupBy(wallItems.signupId);
  return new Map(rows.map((row) => [row.signupId, row.count]));
}

// One business's wall: what it offers and how many of each are waiting.
// A business's pickup rules as stored. Anything that no longer fits the shape is
// treated as no rules, so an old row can never break a wall.
export const storedPickup = (value: unknown): Pickup | null =>
  value ? (PickupSchema.safeParse(value).data ?? null) : null;

export async function getWall(c: Context<{ Bindings: Env }>) {
  const id = c.req.param("id") ?? "";
  if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
  const tester = await seesTests(c);
  const db = getDb(c.env.DATABASE_URL);
  const [place] = await db
    .select()
    .from(signups)
    .where(and(eq(signups.id, id), businessFor(tester)))
    .limit(1);
  if (!place) return c.json({ error: "not_found" }, 404);
  const pickup = storedPickup(place.pickup);
  const now = new Date();
  const { wall: rules } = await readAppSettings(c.env.DATABASE_URL);
  const closes = rules.pickupTimesEnforced ? pickupClosesAt(pickup, now) : null;

  const rows = await db
    .select({
      id: wallItems.id,
      name: wallItems.name,
      description: wallItems.description,
      priceCents: wallItems.priceCents,
      active: wallItems.active,
      mediaKey: wallItems.mediaKey,
      mediaType: wallItems.mediaType,
      limit: wallItems.coverLimitPerDay,
      available: sql<number>`(count(${wallUnits.id}) filter (where ${unitIsWaiting}))::int`,
      paid: sql<number>`(count(${wallUnits.id}) filter (where ${unitIsWaiting} and ${unitIsPaid}))::int`,
    })
    .from(wallItems)
    .leftJoin(wallUnits, eq(wallUnits.itemId, wallItems.id))
    .where(
      and(
        eq(wallItems.signupId, id),
        isNull(wallItems.archivedAt),
        // One an admin set up shows once the business has given it a price.
        eq(wallItems.pricePending, false),
      ),
    )
    .groupBy(wallItems.id)
    .orderBy(asc(wallItems.createdAt));
  // A paused item stays up only while some are still waiting to be claimed.
  const covered = await coveredToday(
    c.env.DATABASE_URL,
    rules.coverLimitsEnabled
      ? rows.filter((item) => item.limit !== null).map((item) => item.id)
      : [],
    pickup?.timeZone ?? "",
    rules.coverHoldMinutes,
  );
  // What givers paid for waits for the business's payout account.
  const holding = !place.stripePayoutsReady && (await claimsNeedAccount(c.env));
  const items = rows
    .filter((item) => item.active || item.available > 0)
    .map(({ mediaKey, mediaType, limit, paid, ...item }) => {
      const coverLimitPerDay = rules.coverLimitsEnabled ? limit : null;
      return {
        ...item,
        available: holding ? item.available - paid : item.available,
        heldForPayout: holding ? paid : 0,
        coverLimitPerDay,
        coverLeftToday: coverLeft(coverLimitPerDay, covered.get(item.id) ?? 0),
        media: itemMedia(mediaKey, mediaType),
      };
    });

  // Items with no price yet, and how many neighbors would cover each.
  const viewer = rules.itemInterestEnabled ? await currentUser(c) : null;
  const guest =
    rules.itemInterestEnabled && rules.itemInterestGuests && !viewer
      ? await guestOf(c)
      : null;
  const hopedRows = rules.itemInterestEnabled
    ? await db
        .select({
          id: wallItems.id,
          name: wallItems.name,
          description: wallItems.description,
          mediaKey: wallItems.mediaKey,
          mediaType: wallItems.mediaType,
          interested: interestCount,
          mine: viewer
            ? sql<boolean>`exists (select 1 from item_interest x where x.item_id = wall_items.id and x.user_id = ${viewer.id})`
            : guest
              ? sql<boolean>`exists (select 1 from item_interest_guests g where g.item_id = wall_items.id and g.guest = ${guest})`
              : sql<boolean>`false`,
        })
        .from(wallItems)
        .where(
          and(
            eq(wallItems.signupId, id),
            isNull(wallItems.archivedAt),
            eq(wallItems.pricePending, true),
            eq(wallItems.active, true),
          ),
        )
        .orderBy(asc(wallItems.createdAt))
    : [];
  const hoped = hopedRows.map(({ mediaKey, mediaType, ...item }) => ({
    ...item,
    media: itemMedia(mediaKey, mediaType),
  }));

  const body: WallResponse = {
    hoped,
    merchant: {
      id: place.id,
      name: nameOf(place.organizationName, place.isTest),
      category: place.category ?? "other",
      categoryOther: place.categoryOther,
      givesForFree: place.organizationType === "gives_for_free",
      test: place.isTest,
      address: place.address ?? "",
      city: place.city ?? "",
      state: place.state ?? "",
      postalCode: place.postalCode ?? "",
      latitude: place.latitude ?? 0,
      longitude: place.longitude ?? 0,
      website: place.website,
      description: place.description,
      logoUrl: place.logoType ? `/partners/${place.id}/logo` : null,
      available: items.reduce((sum, item) => sum + item.available, 0),
      openNow: pickupOpenAt(pickup, now),
    },
    items,
    pickup: {
      lines: pickupLines(pickup),
      note: pickup?.note ?? "",
      openNow: pickupOpenAt(pickup, now),
      closesAt: closes?.at.toISOString() ?? null,
      closesClock: closes?.clock ?? null,
      claimableNow:
        !closes ||
        closes.at.getTime() - now.getTime() >= rules.lastClaimMinutes * 60_000,
    },
  };
  // What someone signed in is sent says which they asked for, so it is theirs.
  await listCache(
    c,
    tester || ((viewer !== null || guest !== null) && hoped.length > 0),
  );
  return c.json(body);
}

// An item's photo or video, straight from the bucket. Only while the item is on the
// wall of a business the public may see, so hiding a business hides its pictures.
// Videos are asked for in pieces; iPhones will not play one served any other way.
export async function getWallMedia(c: Context<{ Bindings: Env }>) {
  const key = c.req.param("key") ?? "";
  if (!UUID.test(key) || !c.env.MEDIA) {
    return c.json({ error: "not_found" }, 404);
  }
  const [item] = await getDb(c.env.DATABASE_URL)
    .select({ type: wallItems.mediaType })
    .from(wallItems)
    .innerJoin(signups, eq(signups.id, wallItems.signupId))
    .where(
      and(
        eq(wallItems.mediaKey, key),
        isNull(wallItems.archivedAt),
        // A picture is asked for without a sign-in, so a test business's is
        // served to anyone who has its address, which only testers are given.
        isLiveBusiness,
      ),
    )
    .limit(1);
  if (!item?.type) return c.json({ error: "not_found" }, 404);
  // The key changes with every upload, so a copy can be kept for good.
  return serveMedia(c, key, item.type, "public, max-age=31536000, immutable");
}

// Sends a file from the bucket, whole or the piece asked for.
export async function serveMedia(
  // Any route's context: only the request and the bucket are used.
  c: Pick<Context<{ Bindings: Env }>, "req" | "env" | "json" | "body">,
  key: string,
  type: string,
  cacheControl: string,
) {
  if (!c.env.MEDIA) return c.json({ error: "not_found" }, 404);
  const ranged = c.req.header("range") !== undefined;
  const object = await c.env.MEDIA.get(key, {
    range: ranged ? c.req.raw.headers : undefined,
  }).catch(() => null);
  if (!object) return c.json({ error: "not_found" }, 404);

  const headers: Record<string, string> = {
    "Content-Type": type,
    "Accept-Ranges": "bytes",
    "Cache-Control": cacheControl,
    // The bytes came from a business's phone. Never let a browser guess a type or
    // run anything inside them.
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'",
  };
  const range = object.range as
    | { offset?: number; length?: number }
    | undefined;
  if (ranged && range?.offset !== undefined && range.length !== undefined) {
    const end = range.offset + range.length - 1;
    headers["Content-Range"] = `bytes ${range.offset}-${end}/${object.size}`;
    headers["Content-Length"] = String(range.length);
    return c.body(object.body, 206, headers);
  }
  headers["Content-Length"] = String(object.size);
  return c.body(object.body, 200, headers);
}

// Letters and digits that are hard to mix up when read off a phone.
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
function ticketCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(TICKET_CODE_LENGTH));
  return Array.from(
    bytes,
    (byte) => CODE_ALPHABET[byte % CODE_ALPHABET.length],
  ).join("");
}

const ticketColumns = {
  id: wallUnits.id,
  code: wallUnits.code,
  heldUntil: wallUnits.heldUntil,
  claimedAt: wallUnits.claimedAt,
  pickupAt: wallUnits.pickupAt,
  pickup: signups.pickup,
  itemName: wallItems.name,
  approval: wallUnits.approval,
  approvalAt: wallUnits.approvalAt,
  offerPickupAt: wallUnits.offerPickupAt,
  offerItem: sql<
    string | null
  >`(select name from wall_items where id = ${wallUnits.offerItemId})`,
  substitute: sql<
    string | null
  >`(select name from wall_items where id = ${wallUnits.substituteItemId})`,
  merchantId: signups.id,
  merchantName: signups.organizationName,
  logoType: signups.logoType,
  storeNumber: signups.storeNumber,
  address: signups.address,
  city: signups.city,
  state: signups.state,
  postalCode: signups.postalCode,
};

// Who is claiming: someone signed in, or a phone or browser with no account.
type Claimer = { userId: string } | { guest: string; net: string };
type ClaimEnv = { Bindings: Env; Variables: { claimer: Claimer } };

const heldByClaimer = (claimer: Claimer) =>
  "userId" in claimer
    ? eq(wallUnits.heldBy, claimer.userId)
    : eq(wallUnits.heldByGuest, claimer.guest);

// Lets a request through for someone signed in, or for a guest when an admin
// allows claiming without an account.
const requireClaimer: MiddlewareHandler<ClaimEnv> = async (c, next) => {
  const user = await currentUser(c);
  if (user) {
    c.set("claimer", { userId: user.id });
    return next();
  }
  const guest = c.req.header(GUEST_HEADER) ?? "";
  if (!/^[\w-]{32,100}$/.test(guest)) {
    return c.json({ error: "signed_out" }, 401);
  }
  const { wall } = await readAppSettings(c.env.DATABASE_URL);
  if (!wall.guestClaimsEnabled) {
    return c.json({ error: "account_needed" }, 401);
  }
  c.set("claimer", {
    guest: await sha256Hex(`guest:${guest}`),
    net: await sha256Hex(
      `net:${c.req.header("cf-connecting-ip") ?? "unknown"}`,
    ),
  });
  await next();
};

async function ticketsOf(
  databaseUrl: string,
  claimer: Claimer,
  unitId?: string,
): Promise<Ticket[]> {
  const rows = await getDb(databaseUrl)
    .select(ticketColumns)
    .from(wallUnits)
    .innerJoin(wallItems, eq(wallItems.id, wallUnits.itemId))
    .innerJoin(signups, eq(signups.id, wallItems.signupId))
    .where(
      and(
        heldByClaimer(claimer),
        unitIsHeld,
        unitId ? eq(wallUnits.id, unitId) : undefined,
      ),
    )
    .orderBy(asc(wallUnits.heldUntil));
  const { wall } = await readAppSettings(databaseUrl);
  const now = new Date();
  return rows.map((row) => ({
    pickupAt: row.pickupAt?.toISOString() ?? null,
    pickupUntil:
      "userId" in claimer && wall.pickupTimeEnabled
        ? (latestPickup(wall, row, now)?.toISOString() ?? null)
        : null,
    id: row.id,
    code: row.code ?? "",
    ...approvalOf(row, wall.approvalMinutes, now),
    merchantId: row.merchantId,
    merchantName: row.merchantName ?? "",
    address: row.address ?? "",
    city: row.city ?? "",
    state: row.state ?? "",
    postalCode: row.postalCode ?? "",
    expiresAt: (row.heldUntil ?? new Date()).toISOString(),
    logoUrl: row.logoType ? `/partners/${row.merchantId}/logo` : null,
    storeNumber: row.storeNumber || null,
  }));
}

// Where a pickup stands, what the business suggested, and the name to show:
// the item the person agreed to take instead, when there is one. A claim the
// business has not answered in time counts as confirmed; nothing sweeps them.
export function approvalOf(
  row: {
    itemName: string;
    approval: string | null;
    approvalAt: Date | null;
    offerPickupAt: Date | null;
    offerItem: string | null;
    substitute: string | null;
  },
  minutes: number,
  now: Date,
): {
  itemName: string;
  insteadOf: string | null;
  approval: ApprovalState;
  offer: PickupOffer | null;
} {
  const approval: ApprovalState =
    row.approval === "offer" && (row.offerPickupAt || row.offerItem)
      ? "offer"
      : row.approval === "pending" &&
          (row.approvalAt?.getTime() ?? 0) + minutes * 60_000 > now.getTime()
        ? "pending"
        : "confirmed";
  return {
    itemName: row.substitute ?? row.itemName,
    insteadOf: row.substitute ? row.itemName : null,
    approval,
    offer:
      approval === "offer"
        ? {
            pickupAt: row.offerPickupAt?.toISOString() ?? null,
            itemName: row.offerItem,
          }
        : null,
  };
}

// The latest moment someone may say they will collect an item: a limit counted
// from when they claimed it, and never past the end of pickup for the day.
// Null when that has already gone by.
function latestPickup(
  wall: { pickupTimesEnforced: boolean; pickupTimeMaxMinutes: number },
  row: { claimedAt: Date | null; pickup: unknown },
  now: Date,
): Date | null {
  const closes = wall.pickupTimesEnforced
    ? pickupClosesAt(storedPickup(row.pickup), now)
    : null;
  const latest = Math.min(
    (row.claimedAt ?? now).getTime() + wall.pickupTimeMaxMinutes * 60_000,
    closes?.at.getTime() ?? Number.POSITIVE_INFINITY,
  );
  return latest > now.getTime() ? new Date(latest) : null;
}

// A time of day on the business's own clock, like "5:30 PM", or null when its
// time zone is not known.
export function clockIn(
  timeZone: string | undefined,
  when: Date,
): string | null {
  if (!timeZone) return null;
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone,
      hour: "numeric",
      minute: "2-digit",
    }).format(when);
  } catch {
    return null;
  }
}

// Tells the people who run the business by email, beside the push. It never
// says who claimed, and never throws.
async function claimEmail(
  env: Env,
  signupId: string,
  details: {
    itemName: string;
    collectBy: string | null;
    pickupTime: string | null;
    timeChosen: boolean;
    confirmMinutes?: number | null;
  },
): Promise<void> {
  const { notifications } = await readAppSettings(env.DATABASE_URL).catch(
    () => ({ notifications: null }),
  );
  if (!notifications?.claimEmailToBusiness) return;
  await emailBusiness(env, signupId, (to) =>
    businessClaimed({ ...to, ...details }),
  );
}

export const wallRoutes = new Hono<ClaimEnv>();

// Saying "I'd cover this" about an item with no price yet, and taking it back.
// Each account counts once, and so does each phone or browser with none while
// an admin allows that. Only for an item on a wall they can see.
const interestIn = async (c: Context<ClaimEnv>, wanted: boolean) => {
  const itemId = c.req.param("id") ?? "";
  if (!UUID.test(itemId)) return c.json({ error: "not_found" }, 404);
  const { wall } = await readAppSettings(c.env.DATABASE_URL);
  if (!wall.itemInterestEnabled) return c.json({ error: "not_found" }, 404);
  const user = await currentUser(c);
  const guest = user || !wall.itemInterestGuests ? null : await guestOf(c);
  if (!user && !guest) return c.json({ error: "unauthorized" }, 401);
  const db = getDb(c.env.DATABASE_URL);
  const [item] = await db
    .select({ id: wallItems.id })
    .from(wallItems)
    .innerJoin(signups, eq(signups.id, wallItems.signupId))
    .where(
      and(
        eq(wallItems.id, itemId),
        isNull(wallItems.archivedAt),
        eq(wallItems.pricePending, true),
        eq(wallItems.active, true),
        businessFor(await seesTests(c)),
      ),
    )
    .limit(1);
  if (!item) return c.json({ error: "not_found" }, 404);
  if (user && wanted) {
    await db
      .insert(itemInterest)
      .values({ itemId, userId: user.id })
      .onConflictDoNothing();
  } else if (user) {
    await db
      .delete(itemInterest)
      .where(
        and(eq(itemInterest.itemId, itemId), eq(itemInterest.userId, user.id)),
      );
  } else if (guest && wanted) {
    await db
      .insert(itemInterestGuests)
      .values({ itemId, guest })
      .onConflictDoNothing();
  } else if (guest) {
    await db
      .delete(itemInterestGuests)
      .where(
        and(
          eq(itemInterestGuests.itemId, itemId),
          eq(itemInterestGuests.guest, guest),
        ),
      );
  }
  const [count] = await db
    .select({ n: interestCount })
    .from(wallItems)
    .where(eq(wallItems.id, itemId));
  const body: ItemInterestResponse = {
    interested: count?.n ?? 0,
    mine: wanted,
  };
  return c.json(body);
};
wallRoutes.post("/items/:id/interest", (c) => interestIn(c, true));
wallRoutes.delete("/items/:id/interest", (c) => interestIn(c, false));

// Claims one waiting item and holds it for a while. Nobody is asked why they need
// it; the limits only stop one person emptying a wall. Someone without an account
// gets tighter limits, counted for their phone or browser.
wallRoutes.post("/items/:id/claim", requireClaimer, async (c) => {
  const itemId = c.req.param("id");
  if (!UUID.test(itemId)) return c.json({ error: "not_found" }, 404);
  const { wall } = await readAppSettings(c.env.DATABASE_URL);
  if (!wall.claimsEnabled) return c.json({ error: "claims_off" }, 503);

  const db = getDb(c.env.DATABASE_URL);
  const claimer = c.var.claimer;
  const guest = "guest" in claimer ? claimer : null;
  const limits = guest
    ? {
        active: 1,
        perDay: wall.guestMaxClaimsPerDay,
        holdMinutes: wall.guestHoldMinutes,
      }
    : {
        active: wall.maxActiveTickets,
        perDay: wall.maxClaimsPerDay,
        holdMinutes: wall.holdMinutes,
      };
  const [item] = await db
    .select({
      id: wallItems.id,
      name: wallItems.name,
      signupId: wallItems.signupId,
      pickup: signups.pickup,
      pickupApproval: signups.pickupApproval,
      payoutsReady: signups.stripePayoutsReady,
    })
    .from(wallItems)
    .innerJoin(signups, eq(signups.id, wallItems.signupId))
    .where(
      and(
        eq(wallItems.id, itemId),
        isNull(wallItems.archivedAt),
        businessFor(await seesTests(c)),
      ),
    )
    .limit(1);
  if (!item) return c.json({ error: "not_found" }, 404);
  // What a giver paid for waits until the business can be paid for it.
  const ownOnly = !item.payoutsReady && (await claimsNeedAccount(c.env));
  // Holding an item when nobody can hand it over only keeps it from someone else.
  const pickup = storedPickup(item.pickup);
  const now = new Date();
  if (wall.pickupTimesEnforced && !pickupOpenAt(pickup, now)) {
    return c.json({ error: "pickup_closed", lines: pickupLines(pickup) }, 409);
  }
  // The same for someone signed in and for a guest: a ticket is never good after
  // pickup ends for the day, and none is given with too little time left to use.
  const closes = wall.pickupTimesEnforced ? pickupClosesAt(pickup, now) : null;
  if (
    closes &&
    closes.at.getTime() - now.getTime() < wall.lastClaimMinutes * 60_000
  ) {
    return c.json({ error: "pickup_closing", lines: pickupLines(pickup) }, 409);
  }

  const lastDay = gt(wallUnits.claimedAt, new Date(Date.now() - 86_400_000));
  const [counts] = await db
    .select({
      holding: sql<number>`(count(*) filter (where ${unitIsHeld}))::int`,
      today: sql<number>`count(*)::int`,
    })
    .from(wallUnits)
    .where(and(heldByClaimer(claimer), lastDay));
  if ((counts?.holding ?? 0) >= limits.active) {
    return c.json({ error: "holding_too_many" }, 409);
  }
  if ((counts?.today ?? 0) >= limits.perDay) {
    return c.json({ error: "daily_limit" }, 429);
  }
  if (guest) {
    const [network] = await db
      .select({ today: sql<number>`count(*)::int` })
      .from(wallUnits)
      .where(
        and(
          eq(wallUnits.heldByNet, guest.net),
          isNotNull(wallUnits.heldByGuest),
          lastDay,
        ),
      );
    if ((network?.today ?? 0) >= wall.guestMaxClaimsPerNetworkPerDay) {
      return c.json({ error: "daily_limit" }, 429);
    }
  }

  const heldUntil = new Date(
    Math.min(
      Date.now() + limits.holdMinutes * 60_000,
      closes?.at.getTime() ?? Number.POSITIVE_INFINITY,
    ),
  );
  // A business that confirms each pickup itself is asked; otherwise a claim
  // inside its pickup times is confirmed at once.
  const manual = wall.approvalEnabled && item.pickupApproval === "manual";
  // One statement, so two people tapping at once can never get the same unit.
  const [held] = await db
    .update(wallUnits)
    .set({
      status: "held",
      heldBy: guest ? null : (claimer as { userId: string }).userId,
      heldByGuest: guest?.guest ?? null,
      heldByNet: guest?.net ?? null,
      heldUntil,
      code: ticketCode(),
      claimedAt: new Date(),
      pickupAt: null,
      approval: manual ? "pending" : null,
      approvalAt: manual ? new Date() : null,
      offerPickupAt: null,
      offerItemId: null,
      substituteItemId: null,
    })
    .where(
      sql`${wallUnits.id} = (
        select u.id from wall_units u
        where u.item_id = ${itemId}
          and (u.status = 'available' or (u.status = 'held' and u.held_until < now()))
          ${ownOnly ? sql`and u.gift_id is null and u.pay_cents is null` : sql``}
        order by u.created_at
        limit 1
        for update skip locked
      )`,
    )
    .returning({ id: wallUnits.id });
  if (!held) {
    if (ownOnly) {
      const [waitingPaid] = await db
        .select({ id: wallUnits.id })
        .from(wallUnits)
        .where(and(eq(wallUnits.itemId, itemId), unitIsWaiting, unitIsPaid))
        .limit(1);
      if (waitingPaid) return c.json({ error: "payout_pending" }, 409);
    }
    return c.json({ error: "none_left" }, 409);
  }

  const [ticket] = await ticketsOf(c.env.DATABASE_URL, claimer, held.id);
  // Tell the business someone is on their way. It never says who.
  await afterResponse(
    c,
    Promise.all([
      pushToManagers(c.env, "claimToBusiness", item.signupId, {
        title: manual ? "Confirm a pickup" : "Someone claimed an item",
        body: manual
          ? `${item.name}. Confirm it, or suggest another time or item. It confirms itself in ${wall.approvalMinutes} minutes.`
          : `${item.name}. They have ${Math.max(1, Math.round((heldUntil.getTime() - Date.now()) / 60_000))} minutes to pick it up.`,
        url: "/manage",
      }),
      claimEmail(c.env, item.signupId, {
        itemName: item.name,
        collectBy: clockIn(pickup?.timeZone, heldUntil),
        pickupTime: null,
        timeChosen: false,
        confirmMinutes: manual ? wall.approvalMinutes : null,
      }),
    ]).then(() => undefined),
  );
  return c.json(ticket, 201);
});

export const ticketRoutes = new Hono<ClaimEnv>();

// What the person is holding right now.
ticketRoutes.get("/", requireClaimer, async (c) => {
  const body: TicketsResponse = {
    tickets: await ticketsOf(c.env.DATABASE_URL, c.var.claimer),
  };
  c.header("Cache-Control", "no-store");
  return c.json(body);
});

// Puts a held item back on the wall for someone else.
ticketRoutes.delete("/:id", requireClaimer, async (c) => {
  const id = c.req.param("id");
  if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
  const [row] = await getDb(c.env.DATABASE_URL)
    .update(wallUnits)
    .set({
      status: "available",
      heldBy: null,
      heldByGuest: null,
      heldByNet: null,
      heldUntil: null,
      code: null,
      pickupAt: null,
      approval: null,
      approvalAt: null,
      offerPickupAt: null,
      offerItemId: null,
      substituteItemId: null,
    })
    .where(
      and(
        eq(wallUnits.id, id),
        heldByClaimer(c.var.claimer),
        eq(wallUnits.status, "held"),
      ),
    )
    .returning({ id: wallUnits.id });
  if (!row) return c.json({ error: "not_found" }, 404);
  return c.body(null, 204);
});

// Says when the person will collect what they hold, so the business can plan.
// It is then held until that time and a little after. Only for someone signed
// in: a guest's hold stays short.
ticketRoutes.put("/:id/pickup-time", requireClaimer, async (c) => {
  const id = c.req.param("id");
  if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
  const claimer = c.var.claimer;
  if (!("userId" in claimer)) return c.json({ error: "account_needed" }, 403);
  const { wall } = await readAppSettings(c.env.DATABASE_URL);
  if (!wall.pickupTimeEnabled) {
    return c.json({ error: "pickup_time_off" }, 503);
  }
  const parsed = PickupTimeInputSchema.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
  const [ticket] = await ticketsOf(c.env.DATABASE_URL, claimer, id);
  if (!ticket) return c.json({ error: "not_found" }, 404);
  const at = new Date(parsed.data.pickupAt);
  const now = Date.now();
  if (
    !ticket.pickupUntil ||
    at.getTime() < now - 60_000 ||
    at.getTime() > new Date(ticket.pickupUntil).getTime() + 1000
  ) {
    return c.json(
      { error: "pickup_time_out_of_range", until: ticket.pickupUntil },
      400,
    );
  }
  const db = getDb(c.env.DATABASE_URL);
  const [place] = await db
    .select({
      pickup: signups.pickup,
      pickupApproval: signups.pickupApproval,
    })
    .from(signups)
    .where(eq(signups.id, ticket.merchantId))
    .limit(1);
  // A new time is a new thing for such a business to confirm.
  const manual = wall.approvalEnabled && place?.pickupApproval === "manual";
  const pickup = storedPickup(place?.pickup);
  const closes = wall.pickupTimesEnforced
    ? pickupClosesAt(pickup, new Date(now))
    : null;
  // Held until then and a little after, never for less time than it already
  // was, and never past the end of pickup.
  const heldUntil = new Date(
    Math.min(
      Math.max(
        at.getTime() + wall.pickupTimeGraceMinutes * 60_000,
        new Date(ticket.expiresAt).getTime(),
      ),
      closes?.at.getTime() ?? Number.POSITIVE_INFINITY,
    ),
  );
  const [saved] = await db
    .update(wallUnits)
    .set({
      pickupAt: at,
      heldUntil,
      approval: manual ? "pending" : null,
      approvalAt: manual ? new Date() : null,
      offerPickupAt: null,
      offerItemId: null,
    })
    .where(and(eq(wallUnits.id, id), heldByClaimer(claimer), unitIsHeld))
    .returning({ id: wallUnits.id });
  if (!saved) return c.json({ error: "not_found" }, 404);
  const clock = clockIn(pickup?.timeZone, at);
  // It never says who.
  await afterResponse(
    c,
    Promise.all([
      pushToManagers(c.env, "claimToBusiness", ticket.merchantId, {
        title: "A pickup time was chosen",
        body: clock
          ? `${ticket.itemName}: they plan to collect it around ${clock}.`
          : `${ticket.itemName}: they said when they plan to collect it.`,
        url: "/manage",
      }),
      claimEmail(c.env, ticket.merchantId, {
        itemName: ticket.itemName,
        collectBy: clockIn(pickup?.timeZone, heldUntil),
        pickupTime: clock,
        timeChosen: true,
      }),
    ]).then(() => undefined),
  );
  const [after] = await ticketsOf(c.env.DATABASE_URL, claimer, id);
  return c.json(after ?? ticket);
});

// Accepts the change the business suggested: the new time, or the other item.
// To turn it down the person lets the item go, as with any ticket.
ticketRoutes.post("/:id/offer", requireClaimer, async (c) => {
  const id = c.req.param("id");
  if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
  const claimer = c.var.claimer;
  const db = getDb(c.env.DATABASE_URL);
  const { wall } = await readAppSettings(c.env.DATABASE_URL);
  const [unit] = await db
    .select({
      heldUntil: wallUnits.heldUntil,
      offerPickupAt: wallUnits.offerPickupAt,
      offerItemId: wallUnits.offerItemId,
      signupId: wallItems.signupId,
      pickup: signups.pickup,
    })
    .from(wallUnits)
    .innerJoin(wallItems, eq(wallItems.id, wallUnits.itemId))
    .innerJoin(signups, eq(signups.id, wallItems.signupId))
    .where(
      and(
        eq(wallUnits.id, id),
        heldByClaimer(claimer),
        unitIsHeld,
        eq(wallUnits.approval, "offer"),
      ),
    )
    .limit(1);
  if (!unit || (!unit.offerPickupAt && !unit.offerItemId)) {
    return c.json({ error: "not_found" }, 404);
  }
  const pickup = storedPickup(unit.pickup);
  const closes = wall.pickupTimesEnforced
    ? pickupClosesAt(pickup, new Date())
    : null;
  const at = unit.offerPickupAt;
  const [saved] = await db
    .update(wallUnits)
    .set({
      approval: "approved",
      offerPickupAt: null,
      offerItemId: null,
      ...(at
        ? {
            pickupAt: at,
            heldUntil: new Date(
              Math.min(
                Math.max(
                  at.getTime() + wall.pickupTimeGraceMinutes * 60_000,
                  unit.heldUntil?.getTime() ?? 0,
                ),
                closes?.at.getTime() ?? Number.POSITIVE_INFINITY,
              ),
            ),
          }
        : {}),
      ...(unit.offerItemId ? { substituteItemId: unit.offerItemId } : {}),
    })
    .where(
      and(
        eq(wallUnits.id, id),
        heldByClaimer(claimer),
        unitIsHeld,
        eq(wallUnits.approval, "offer"),
      ),
    )
    .returning({ id: wallUnits.id });
  if (!saved) return c.json({ error: "not_found" }, 404);
  const [ticket] = await ticketsOf(c.env.DATABASE_URL, claimer, id);
  if (!ticket) return c.json({ error: "not_found" }, 404);
  const clock = at ? clockIn(pickup?.timeZone, at) : null;
  // It never says who.
  await afterResponse(
    c,
    pushToManagers(c.env, "claimToBusiness", unit.signupId, {
      title: "They said yes",
      body: at
        ? `${ticket.itemName}: they will come${clock ? ` around ${clock}` : " at the time you suggested"}.`
        : `They will take ${ticket.itemName}${ticket.insteadOf ? ` in place of ${ticket.insteadOf}` : ""}.`,
      url: "/manage",
    }),
  );
  return c.json(ticket);
});

// How long after a pickup someone may still say thank you, and how many of
// their latest pickups are listed.
const THANKS_DAYS = 30;
const PICKED_UP_SHOWN = 20;

// What the person picked up lately, and whether they have said thank you.
ticketRoutes.get("/picked-up", requireClaimer, async (c) => {
  const claimer = c.var.claimer;
  c.header("Cache-Control", "no-store");
  if (!("userId" in claimer)) {
    return c.json({ pickedUp: [] } satisfies PickedUpResponse);
  }
  const db = getDb(c.env.DATABASE_URL);
  const rows = await db
    .select({
      id: wallUnits.id,
      itemName: wallItems.name,
      merchantName: signups.organizationName,
      redeemedAt: wallUnits.redeemedAt,
      giverId: gifts.userId,
    })
    .from(wallUnits)
    .innerJoin(wallItems, eq(wallItems.id, wallUnits.itemId))
    .innerJoin(signups, eq(signups.id, wallItems.signupId))
    .leftJoin(gifts, eq(gifts.id, wallUnits.giftId))
    .where(
      and(
        eq(wallUnits.heldBy, claimer.userId),
        eq(wallUnits.status, "redeemed"),
        gt(
          wallUnits.redeemedAt,
          new Date(Date.now() - THANKS_DAYS * 86_400_000),
        ),
      ),
    )
    .orderBy(desc(wallUnits.redeemedAt))
    .limit(PICKED_UP_SHOWN);
  const said = rows.length
    ? await db
        .select({
          unitId: thanks.unitId,
          recipient: thanks.recipient,
          message: thanks.message,
        })
        .from(thanks)
        .where(
          inArray(
            thanks.unitId,
            rows.map((row) => row.id),
          ),
        )
    : [];
  const saidTo = (unitId: string, recipient: string) =>
    ThanksKeySchema.nullable()
      .catch(null)
      .parse(
        said.find((one) => one.unitId === unitId && one.recipient === recipient)
          ?.message ?? null,
      );
  const body: PickedUpResponse = {
    pickedUp: rows.map((row) => ({
      id: row.id,
      itemName: row.itemName,
      merchantName: row.merchantName ?? "",
      handedAt: (row.redeemedAt ?? new Date()).toISOString(),
      hasGiver: row.giverId !== null,
      thanked: {
        business: saidTo(row.id, "business"),
        giver: saidTo(row.id, "giver"),
      },
    })),
  };
  return c.json(body);
});

// Sends one ready-made thank-you for something picked up, to the business or
// to the giver who covered it. Once to each, and it never says who sent it.
ticketRoutes.post("/:id/thanks", requireClaimer, async (c) => {
  const id = c.req.param("id");
  if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
  const claimer = c.var.claimer;
  if (!("userId" in claimer)) return c.json({ error: "account_needed" }, 403);
  const { wall } = await readAppSettings(c.env.DATABASE_URL);
  if (!wall.thanksEnabled) return c.json({ error: "thanks_off" }, 503);
  const parsed = ThanksInputSchema.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
  const { to, message } = parsed.data;
  const db = getDb(c.env.DATABASE_URL);
  const [unit] = await db
    .select({
      id: wallUnits.id,
      itemName: wallItems.name,
      signupId: wallItems.signupId,
      giverId: gifts.userId,
    })
    .from(wallUnits)
    .innerJoin(wallItems, eq(wallItems.id, wallUnits.itemId))
    .leftJoin(gifts, eq(gifts.id, wallUnits.giftId))
    .where(
      and(
        eq(wallUnits.id, id),
        eq(wallUnits.heldBy, claimer.userId),
        eq(wallUnits.status, "redeemed"),
        gt(
          wallUnits.redeemedAt,
          new Date(Date.now() - THANKS_DAYS * 86_400_000),
        ),
      ),
    )
    .limit(1);
  if (!unit) return c.json({ error: "not_found" }, 404);
  if (to === "giver" && !unit.giverId) {
    return c.json({ error: "no_giver" }, 409);
  }
  const [saved] = await db
    .insert(thanks)
    .values({ unitId: unit.id, recipient: to, message })
    .onConflictDoNothing()
    .returning({ id: thanks.id });
  if (!saved) return c.json({ error: "already_thanked" }, 409);
  const words = thanksText(message) ?? "";
  await afterResponse(
    c,
    to === "giver"
      ? pushToUsers(c.env, "thanks", [unit.giverId], {
          title: "Someone says thank you",
          body: `Whoever picked up the ${unit.itemName} you covered says: "${words}"`,
          url: "/account",
        })
      : pushToManagers(c.env, "thanks", unit.signupId, {
          title: "Someone says thank you",
          body: `Whoever picked up ${unit.itemName} says: "${words}"`,
          url: "/manage",
        }),
  );
  return c.body(null, 204);
});
