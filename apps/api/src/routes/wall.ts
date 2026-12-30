import {
  TICKET_CODE_LENGTH,
  type Ticket,
  type TicketsResponse,
  WALL_MEDIA_TYPES,
  type WallItemMedia,
  type WallMediaType,
  type WallResponse,
} from "@coverdit/shared";
import { and, asc, eq, gt, isNotNull, isNull, sql } from "drizzle-orm";
import { type Context, Hono } from "hono";
import { getDb } from "../db/client";
import { signups, wallItems, wallUnits } from "../db/schema";
import type { Env } from "../env";
import { type UserEnv, requireUser } from "../lib/userAuth";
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

  const rows = await db
    .select({
      id: wallItems.id,
      name: wallItems.name,
      description: wallItems.description,
      priceCents: wallItems.priceCents,
      active: wallItems.active,
      mediaKey: wallItems.mediaKey,
      mediaType: wallItems.mediaType,
      available: sql<number>`(count(${wallUnits.id}) filter (where ${unitIsWaiting}))::int`,
    })
    .from(wallItems)
    .leftJoin(wallUnits, eq(wallUnits.itemId, wallItems.id))
    .where(and(eq(wallItems.signupId, id), isNull(wallItems.archivedAt)))
    .groupBy(wallItems.id)
    .orderBy(asc(wallItems.createdAt));
  // A paused item stays up only while some are still waiting to be claimed.
  const items = rows
    .filter((item) => item.active || item.available > 0)
    .map(({ mediaKey, mediaType, ...item }) => ({
      ...item,
      media: itemMedia(mediaKey, mediaType),
    }));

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
    },
    items,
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

  const ranged = c.req.header("range") !== undefined;
  const object = await c.env.MEDIA.get(key, {
    range: ranged ? c.req.raw.headers : undefined,
  }).catch(() => null);
  if (!object) return c.json({ error: "not_found" }, 404);

  const headers: Record<string, string> = {
    "Content-Type": item.type,
    "Accept-Ranges": "bytes",
    // The key changes with every upload, so a copy can be kept for good.
    "Cache-Control": "public, max-age=31536000, immutable",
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
  address: signups.address,
  city: signups.city,
  state: signups.state,
  postalCode: signups.postalCode,
};

async function ticketsOf(
  databaseUrl: string,
  userId: string,
  unitId?: string,
): Promise<Ticket[]> {
  const rows = await getDb(databaseUrl)
    .select(ticketColumns)
    .from(wallUnits)
    .innerJoin(wallItems, eq(wallItems.id, wallUnits.itemId))
    .innerJoin(signups, eq(signups.id, wallItems.signupId))
    .where(
      and(
        eq(wallUnits.heldBy, userId),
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
  }));
}

export const wallRoutes = new Hono<UserEnv>();

// Claims one waiting item for the signed-in person and holds it for a while. They
// are never asked why they need it; the limits only stop one person emptying a wall.
wallRoutes.post("/items/:id/claim", requireUser, async (c) => {
  const itemId = c.req.param("id");
  if (!UUID.test(itemId)) return c.json({ error: "not_found" }, 404);
  const { wall } = await readAppSettings(c.env.DATABASE_URL);
  if (!wall.claimsEnabled) return c.json({ error: "claims_off" }, 503);

  const db = getDb(c.env.DATABASE_URL);
  const userId = c.var.user.id;
  const [item] = await db
    .select({ id: wallItems.id })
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

  const [counts] = await db
    .select({
      holding: sql<number>`(count(*) filter (where ${unitIsHeld}))::int`,
      today: sql<number>`count(*)::int`,
    })
    .from(wallUnits)
    .where(
      and(
        eq(wallUnits.heldBy, userId),
        gt(wallUnits.claimedAt, new Date(Date.now() - 86_400_000)),
      ),
    );
  if ((counts?.holding ?? 0) >= wall.maxActiveTickets) {
    return c.json({ error: "holding_too_many" }, 409);
  }
  if ((counts?.today ?? 0) >= wall.maxClaimsPerDay) {
    return c.json({ error: "daily_limit" }, 429);
  }

  // One statement, so two people tapping at once can never get the same unit.
  const [held] = await db
    .update(wallUnits)
    .set({
      status: "held",
      heldBy: userId,
      heldUntil: new Date(Date.now() + wall.holdMinutes * 60_000),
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

  const [ticket] = await ticketsOf(c.env.DATABASE_URL, userId, held.id);
  return c.json(ticket, 201);
});

export const ticketRoutes = new Hono<UserEnv>();

// What the person is holding right now.
ticketRoutes.get("/", requireUser, async (c) => {
  const body: TicketsResponse = {
    tickets: await ticketsOf(c.env.DATABASE_URL, c.var.user.id),
  };
  return c.json(body);
});

// Puts a held item back on the wall for someone else.
ticketRoutes.delete("/:id", requireUser, async (c) => {
  const id = c.req.param("id");
  if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
  const [row] = await getDb(c.env.DATABASE_URL)
    .update(wallUnits)
    .set({ status: "available", heldBy: null, heldUntil: null, code: null })
    .where(
      and(
        eq(wallUnits.id, id),
        eq(wallUnits.heldBy, c.var.user.id),
        eq(wallUnits.status, "held"),
      ),
    )
    .returning({ id: wallUnits.id });
  if (!row) return c.json({ error: "not_found" }, 404);
  return c.body(null, 204);
});
