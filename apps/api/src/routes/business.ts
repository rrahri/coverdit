import {
  type ManagedWallsResponse,
  RedeemTicketInputSchema,
  WallItemInputSchema,
  WallStockInputSchema,
} from "@coverdit/shared";
import { and, asc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { Hono, type MiddlewareHandler } from "hono";
import { getDb } from "../db/client";
import { signups, wallItems, wallManagers, wallUnits } from "../db/schema";
import { type UserEnv, requireUser } from "../lib/userAuth";
import { readAppSettings } from "./appConfig";
import { unitIsHeld, unitIsWaiting } from "./wall";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// What a business does with its own wall, from the app. An admin decides which app
// accounts manage which business (wall_managers); nothing here trusts an email.
export const businessRoutes = new Hono<UserEnv>();
businessRoutes.use("*", requireUser);

async function manages(databaseUrl: string, userId: string, signupId: string) {
  if (!UUID.test(signupId)) return false;
  const [row] = await getDb(databaseUrl)
    .select({ signupId: wallManagers.signupId })
    .from(wallManagers)
    .where(
      and(eq(wallManagers.userId, userId), eq(wallManagers.signupId, signupId)),
    )
    .limit(1);
  return Boolean(row);
}

// Routes with :wallId in the path: only for that wall's managers.
const requireWall: MiddlewareHandler<UserEnv> = async (c, next) => {
  const wallId = c.req.param("wallId") ?? "";
  if (!(await manages(c.env.DATABASE_URL, c.var.user.id, wallId))) {
    return c.json({ error: "not_found" }, 404);
  }
  await next();
};

// Routes with :itemId in the path: only for an item on a wall the person manages.
type ItemEnv = UserEnv & {
  Variables: UserEnv["Variables"] & {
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
  if (
    !item ||
    !(await manages(c.env.DATABASE_URL, c.var.user.id, item.signupId))
  ) {
    return c.json({ error: "not_found" }, 404);
  }
  c.set("item", item);
  await next();
};

// Every wall the person manages, with its items and what is being held.
businessRoutes.get("/", async (c) => {
  const db = getDb(c.env.DATABASE_URL);
  const places = await db
    .select({
      id: signups.id,
      name: signups.organizationName,
      approvedAt: signups.approvedAt,
      hiddenAt: signups.hiddenAt,
    })
    .from(wallManagers)
    .innerJoin(signups, eq(signups.id, wallManagers.signupId))
    .where(eq(wallManagers.userId, c.var.user.id))
    .orderBy(asc(signups.organizationName));
  const ids = places.map((place) => place.id);
  if (ids.length === 0) {
    return c.json({ walls: [] } satisfies ManagedWallsResponse);
  }

  const items = await db
    .select({
      id: wallItems.id,
      signupId: wallItems.signupId,
      name: wallItems.name,
      description: wallItems.description,
      priceCents: wallItems.priceCents,
      active: wallItems.active,
      available: sql<number>`(count(${wallUnits.id}) filter (where ${unitIsWaiting}))::int`,
      ownStock: sql<number>`(count(${wallUnits.id}) filter (where ${unitIsWaiting} and ${wallUnits.giftId} is null))::int`,
      held: sql<number>`(count(${wallUnits.id}) filter (where ${unitIsHeld}))::int`,
      redeemed: sql<number>`(count(${wallUnits.id}) filter (where ${wallUnits.status} = 'redeemed'))::int`,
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
      heldUntil: wallUnits.heldUntil,
    })
    .from(wallUnits)
    .innerJoin(wallItems, eq(wallItems.id, wallUnits.itemId))
    .where(and(inArray(wallItems.signupId, ids), unitIsHeld))
    .orderBy(asc(wallUnits.heldUntil));

  const body: ManagedWallsResponse = {
    walls: places.map((place) => ({
      id: place.id,
      name: place.name ?? "",
      live: place.approvedAt !== null && place.hiddenAt === null,
      items: items
        .filter((item) => item.signupId === place.id)
        .map(({ signupId: _, ...item }) => item),
      holds: holds
        .filter((hold) => hold.signupId === place.id)
        .map((hold) => ({
          id: hold.id,
          itemName: hold.itemName,
          expiresAt: (hold.heldUntil ?? new Date()).toISOString(),
        })),
    })),
  };
  return c.json(body);
});

async function readItemInput(c: { req: { json: () => Promise<unknown> } }) {
  return WallItemInputSchema.safeParse(await c.req.json().catch(() => null));
}

businessRoutes.post("/walls/:wallId/items", requireWall, async (c) => {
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
    })
    .returning({ id: wallItems.id });
  return c.json({ id: item?.id }, 201);
});

// Changes the name, words, price or pause switch. Items already covered keep the
// price their giver paid; the new price applies to what is covered next.
businessRoutes.put("/items/:itemId", requireItem, async (c) => {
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
    })
    .where(eq(wallItems.id, c.var.item.id));
  return c.json({ ok: true });
});

// Takes an item off the wall. Refused while a giver's money is waiting on it: the
// business pauses it instead, and it leaves the wall when the last one is claimed.
businessRoutes.delete("/items/:itemId", requireItem, async (c) => {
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
    .set({ archivedAt: new Date(), active: false })
    .where(eq(wallItems.id, itemId));
  return c.body(null, 204);
});

// Sets how many of an item the business itself has put up. Items covered by
// givers are separate and are never touched here.
businessRoutes.put("/items/:itemId/stock", requireItem, async (c) => {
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
});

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
      live: sql<boolean>`${wallUnits.heldUntil} >= now()`,
    })
    .from(wallUnits)
    .innerJoin(wallItems, eq(wallItems.id, wallUnits.itemId))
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
  return c.json({ itemName: unit.itemName });
});
