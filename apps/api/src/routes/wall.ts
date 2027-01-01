import {
  GUEST_HEADER,
  type Pickup,
  PickupSchema,
  TICKET_CODE_LENGTH,
  type Ticket,
  type TicketsResponse,
  WALL_MEDIA_TYPES,
  type WallItemMedia,
  type WallMediaType,
  type WallResponse,
  pickupClosesAt,
  pickupLines,
  pickupOpenAt,
} from "@coverdit/shared";
import { and, asc, eq, gt, isNotNull, isNull, sql } from "drizzle-orm";
import { type Context, Hono, type MiddlewareHandler } from "hono";
import { getDb } from "../db/client";
import { signups, wallItems, wallUnits } from "../db/schema";
import type { Env } from "../env";
import { coverLeft, coveredToday } from "../lib/coverLimit";
import { sha256Hex } from "../lib/passwords";
import { afterResponse, pushToManagers } from "../lib/push";
import { currentUser } from "../lib/userAuth";
import { readAppSettings } from "./appConfig";
import { listCacheControl } from "./siteSettings";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// A unit is waiting if nobody holds it, or if the hold on it has run out. Nothing
// sweeps expired holds; every query that counts or claims uses this instead.
export const unitIsWaiting = sql`(${wallUnits.status} = 'available' or (${wallUnits.status} = 'held' and ${wallUnits.heldUntil} < now()))`;
export const unitIsHeld = sql`(${wallUnits.status} = 'held' and ${wallUnits.heldUntil} >= now())`;

// A business the public may see: approved by an admin and not put away.
export const isPublicBusiness = and(
  eq(signups.kind, "organization"),
  isNotNull(signups.approvedAt),
  isNull(signups.hiddenAt),
);

// Where the app finds an item's photo or video. Null when it has none.
export function itemMedia(
  key: string | null,
  type: string | null,
): WallItemMedia | null {
  const kind = WALL_MEDIA_TYPES[type as WallMediaType];
  return key && kind ? { kind, url: `/wall/media/${key}` } : null;
}

// How many items are waiting on each wall, by business id.
export async function waitingByBusiness(databaseUrl: string) {
  const rows = await getDb(databaseUrl)
    .select({
      signupId: wallItems.signupId,
      count: sql<number>`count(*)::int`,
    })
    .from(wallUnits)
    .innerJoin(wallItems, eq(wallItems.id, wallUnits.itemId))
    .where(and(isNull(wallItems.archivedAt), unitIsWaiting))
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
  const db = getDb(c.env.DATABASE_URL);
  const [place] = await db
    .select()
    .from(signups)
    .where(and(eq(signups.id, id), isPublicBusiness))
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
    })
    .from(wallItems)
    .leftJoin(wallUnits, eq(wallUnits.itemId, wallItems.id))
    .where(and(eq(wallItems.signupId, id), isNull(wallItems.archivedAt)))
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
  const items = rows
    .filter((item) => item.active || item.available > 0)
    .map(({ mediaKey, mediaType, limit, ...item }) => {
      const coverLimitPerDay = rules.coverLimitsEnabled ? limit : null;
      return {
        ...item,
        coverLimitPerDay,
        coverLeftToday: coverLeft(coverLimitPerDay, covered.get(item.id) ?? 0),
        media: itemMedia(mediaKey, mediaType),
      };
    });

  const body: WallResponse = {
    merchant: {
      id: place.id,
      name: place.organizationName ?? "",
      category: place.category ?? "other",
      categoryOther: place.categoryOther,
      givesForFree: place.organizationType === "gives_for_free",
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
  c.header("Cache-Control", await listCacheControl(c.env.DATABASE_URL));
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
        isPublicBusiness,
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
  itemName: wallItems.name,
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
  return rows.map((row) => ({
    id: row.id,
    code: row.code ?? "",
    itemName: row.itemName,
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

export const wallRoutes = new Hono<ClaimEnv>();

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
    })
    .from(wallItems)
    .innerJoin(signups, eq(signups.id, wallItems.signupId))
    .where(
      and(
        eq(wallItems.id, itemId),
        isNull(wallItems.archivedAt),
        isPublicBusiness,
      ),
    )
    .limit(1);
  if (!item) return c.json({ error: "not_found" }, 404);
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
    })
    .where(
      sql`${wallUnits.id} = (
        select u.id from wall_units u
        where u.item_id = ${itemId}
          and (u.status = 'available' or (u.status = 'held' and u.held_until < now()))
        order by u.created_at
        limit 1
        for update skip locked
      )`,
    )
    .returning({ id: wallUnits.id });
  if (!held) return c.json({ error: "none_left" }, 409);

  const [ticket] = await ticketsOf(c.env.DATABASE_URL, claimer, held.id);
  // Tell the business someone is on their way. It never says who.
  await afterResponse(
    c,
    pushToManagers(c.env, "claimToBusiness", item.signupId, {
      title: "Someone claimed an item",
      body: `${item.name}. They have ${Math.max(1, Math.round((heldUntil.getTime() - Date.now()) / 60_000))} minutes to pick it up.`,
      url: "/manage",
    }),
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
