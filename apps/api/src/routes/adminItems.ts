import {
  AdminItemInputSchema,
  type AdminItemsResponse,
  WALL_MEDIA_TYPES,
  type WallMediaType,
} from "@coverdit/shared";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { type Context, Hono, type MiddlewareHandler } from "hono";
import { getDb } from "../db/client";
import { itemInterest, signups, wallItems, wallUnits } from "../db/schema";
import { type AdminEnv, recordAudit, requireAdmin } from "../lib/adminAuth";
import { readAppSettings } from "./appConfig";
import { forgetFile, looksLike } from "./business";
import { serveMedia, unitIsWaiting } from "./wall";

// An admin setting up a business's items for it: a name, a few words and a
// photo or video, never a price. The business gives each its price, and from
// then on the item is the business's own and an admin no longer changes it.
// Mounted under /admin/api.
type ItemEnv = AdminEnv & {
  Variables: AdminEnv["Variables"] & {
    item: typeof wallItems.$inferSelect;
    business: string;
  };
};
export const itemsAdmin = new Hono<ItemEnv>();

// The audit log only needs who the admin is, which every route here has.
const audit = (
  c: Context<ItemEnv>,
  action: string,
  target: string,
  detail: string,
) =>
  recordAudit(
    c as unknown as Context<AdminEnv>,
    c.var.admin.email,
    action,
    target,
    detail,
  );

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// Where the admin portal fetches an item's picture. The end changes with the
// file, so a replaced picture is never the cached one.
const adminMedia = (id: string, key: string | null, type: string | null) => {
  const kind = WALL_MEDIA_TYPES[type as WallMediaType];
  return key && kind
    ? { kind, url: `/admin/api/items/${id}/media?v=${key.slice(0, 8)}` }
    : null;
};

const businessOf = async (databaseUrl: string, id: string) => {
  if (!UUID.test(id)) return null;
  const [row] = await getDb(databaseUrl)
    .select({ name: signups.organizationName })
    .from(signups)
    .where(and(eq(signups.id, id), eq(signups.kind, "organization")))
    .limit(1);
  return row ?? null;
};

// Finds the item, with the name of its business for the audit log.
const requireItem: MiddlewareHandler<ItemEnv> = async (c, next) => {
  const id = c.req.param("itemId") ?? "";
  if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
  const [row] = await getDb(c.env.DATABASE_URL)
    .select({ item: wallItems, business: signups.organizationName })
    .from(wallItems)
    .innerJoin(signups, eq(signups.id, wallItems.signupId))
    .where(and(eq(wallItems.id, id), isNull(wallItems.archivedAt)))
    .limit(1);
  if (!row) return c.json({ error: "not_found" }, 404);
  c.set("item", row.item);
  c.set("business", row.business ?? "");
  await next();
};
// Once the business has saved an item it is the business's to change.
const requirePending: MiddlewareHandler<ItemEnv> = async (c, next) => {
  if (!c.var.item.pricePending) {
    return c.json({ error: "business_item" }, 409);
  }
  await next();
};

itemsAdmin.get("/signups/:id/items", requireAdmin, async (c) => {
  const id = c.req.param("id");
  if (!(await businessOf(c.env.DATABASE_URL, id))) {
    return c.json({ error: "not_found" }, 404);
  }
  const { wall } = await readAppSettings(c.env.DATABASE_URL);
  const rows = await getDb(c.env.DATABASE_URL)
    .select()
    .from(wallItems)
    .where(and(eq(wallItems.signupId, id), isNull(wallItems.archivedAt)))
    .orderBy(asc(wallItems.createdAt));
  const asked = rows.length
    ? await getDb(c.env.DATABASE_URL)
        .select({
          id: itemInterest.itemId,
          n: sql<number>`count(*)::int`,
        })
        .from(itemInterest)
        .where(
          inArray(
            itemInterest.itemId,
            rows.map((item) => item.id),
          ),
        )
        .groupBy(itemInterest.itemId)
    : [];
  const interest = new Map(asked.map((row) => [row.id, row.n]));
  const body: AdminItemsResponse = {
    items: rows.map((item) => ({
      interested: interest.get(item.id) ?? 0,
      id: item.id,
      name: item.name,
      description: item.description,
      priceCents: item.priceCents,
      pricePending: item.pricePending,
      active: item.active,
      media: adminMedia(item.id, item.mediaKey, item.mediaType),
    })),
    maxItems: wall.maxItems,
  };
  return c.json(body);
});

itemsAdmin.post("/signups/:id/items", requireAdmin, async (c) => {
  const id = c.req.param("id");
  const business = await businessOf(c.env.DATABASE_URL, id);
  if (!business) return c.json({ error: "not_found" }, 404);
  const parsed = AdminItemInputSchema.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
  const { wall } = await readAppSettings(c.env.DATABASE_URL);
  const db = getDb(c.env.DATABASE_URL);
  const [count] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(wallItems)
    .where(and(eq(wallItems.signupId, id), isNull(wallItems.archivedAt)));
  if ((count?.n ?? 0) >= wall.maxItems) {
    return c.json({ error: "too_many_items", max: wall.maxItems }, 422);
  }
  const [item] = await db
    .insert(wallItems)
    .values({
      signupId: id,
      name: parsed.data.name,
      description: parsed.data.description || null,
      priceCents: 0,
      pricePending: true,
    })
    .returning({ id: wallItems.id });
  await audit(
    c,
    "business_item_added",
    id,
    `${business.name ?? ""}: ${parsed.data.name}`,
  );
  return c.json({ id: item?.id }, 201);
});

itemsAdmin.put(
  "/items/:itemId",
  requireAdmin,
  requireItem,
  requirePending,
  async (c) => {
    const parsed = AdminItemInputSchema.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    await getDb(c.env.DATABASE_URL)
      .update(wallItems)
      .set({
        name: parsed.data.name,
        description: parsed.data.description || null,
      })
      .where(eq(wallItems.id, c.var.item.id));
    await audit(
      c,
      "business_item_changed",
      c.var.item.signupId,
      `${c.var.business}: ${parsed.data.name}`,
    );
    return c.json({ ok: true });
  },
);

itemsAdmin.delete(
  "/items/:itemId",
  requireAdmin,
  requireItem,
  requirePending,
  async (c) => {
    const db = getDb(c.env.DATABASE_URL);
    const { item } = c.var;
    // Anything the business itself put up on it goes with it.
    await db
      .update(wallUnits)
      .set({ status: "void" })
      .where(and(eq(wallUnits.itemId, item.id), unitIsWaiting));
    await db
      .update(wallItems)
      .set({
        archivedAt: new Date(),
        active: false,
        mediaKey: null,
        mediaType: null,
      })
      .where(eq(wallItems.id, item.id));
    await forgetFile(c.env.MEDIA, item.mediaKey);
    await audit(
      c,
      "business_item_removed",
      item.signupId,
      `${c.var.business}: ${item.name}`,
    );
    return c.json({ ok: true });
  },
);

// The item's photo or video. The file is the request body; what the browser
// says it is only picks the size limit, and its first bytes must agree.
itemsAdmin.put(
  "/items/:itemId/media",
  requireAdmin,
  requireItem,
  requirePending,
  async (c) => {
    const bucket = c.env.MEDIA;
    const { wall } = await readAppSettings(c.env.DATABASE_URL);
    if (!bucket || !wall.mediaEnabled) {
      return c.json({ error: "media_off" }, 503);
    }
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
    await audit(
      c,
      "business_item_media",
      c.var.item.signupId,
      `${c.var.business}: ${c.var.item.name}`,
    );
    return c.json({ media: adminMedia(c.var.item.id, key, type) });
  },
);

// For the admin to look at, whether or not the business is public yet.
itemsAdmin.get("/items/:itemId/media", requireAdmin, requireItem, async (c) => {
  const { mediaKey, mediaType } = c.var.item;
  if (!mediaKey || !mediaType) return c.json({ error: "not_found" }, 404);
  return serveMedia(c, mediaKey, mediaType, "private, no-store");
});
