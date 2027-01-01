import {
  ApplyToBusinessRequestSchema,
  AssignCityRequestSchema,
  type GiftPlacesResponse,
  areaText,
  coverdIt,
} from "@coverdit/shared";
import { and, asc, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { Hono } from "hono";
import { getDb } from "../db/client";
import {
  giftApplications,
  gifts,
  signups,
  wallItems,
  wallUnits,
} from "../db/schema";
import { type AdminEnv, recordAudit, requireAdmin } from "../lib/adminAuth";
import { emailBusiness } from "../lib/businessMail";
import { businessCovered } from "../lib/emails/businessNotice";
import { pushToManagers } from "../lib/push";
import { readAppSettings } from "./appConfig";
import { isPublicBusiness } from "./wall";

// Putting gifts of money to work at a business, and pointing a gift with no
// city at one. Mounted under /admin/api beside the other gift routes.
export const giftsAdmin = new Hono<AdminEnv>();

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const generalGift = and(isNull(gifts.itemId), isNull(gifts.itemName));
const moneyText = (cents: number) => `$${(cents / 100).toFixed(2)}`;
const areaOf = (row: { city: string | null; state: string | null }) =>
  row.city?.trim() && row.state?.trim()
    ? areaText({ city: row.city.trim(), state: row.state.trim() })
    : null;
const same = (a: string | null, b: string | null) =>
  a !== null && b !== null && a.toLowerCase() === b.toLowerCase();

// The businesses gifts of money can be used at, each with what it offers at a
// price, for the admin to choose from.
giftsAdmin.get("/gifts/places", requireAdmin, async (c) => {
  const rows = await getDb(c.env.DATABASE_URL)
    .select({
      id: signups.id,
      name: signups.organizationName,
      city: signups.city,
      state: signups.state,
      itemId: wallItems.id,
      itemName: wallItems.name,
      priceCents: wallItems.priceCents,
    })
    .from(wallItems)
    .innerJoin(signups, eq(signups.id, wallItems.signupId))
    .where(
      and(
        isPublicBusiness,
        eq(wallItems.active, true),
        isNull(wallItems.archivedAt),
        gt(wallItems.priceCents, 0),
      ),
    )
    .orderBy(asc(signups.organizationName), asc(wallItems.name));
  const places = new Map<string, GiftPlacesResponse["places"][number]>();
  for (const row of rows) {
    const place = places.get(row.id) ?? {
      id: row.id,
      name: row.name ?? "",
      area: areaOf(row),
      items: [],
    };
    place.items.push({
      id: row.itemId,
      name: row.itemName,
      priceCents: row.priceCents,
    });
    places.set(row.id, place);
  }
  const body: GiftPlacesResponse = { places: [...places.values()] };
  return c.json(body);
});

// Uses gifts of money to cover items at a business: the items go on its wall
// as if a giver had covered them there, and the business is paid for each one
// when it hands it over. The money comes from the gifts with no city, or from
// the gifts for the business's own city, oldest gift first. Each gift touched
// gets its own row, all sharing one batch so they are taken back together.
giftsAdmin.post("/gifts/apply-business", requireAdmin, async (c) => {
  const parsed = ApplyToBusinessRequestSchema.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
  const { area, itemId, quantity } = parsed.data;
  const db = getDb(c.env.DATABASE_URL);
  const [item] = await db
    .select({
      name: wallItems.name,
      priceCents: wallItems.priceCents,
      signupId: wallItems.signupId,
      business: signups.organizationName,
      city: signups.city,
      state: signups.state,
    })
    .from(wallItems)
    .innerJoin(signups, eq(signups.id, wallItems.signupId))
    .where(
      and(
        eq(wallItems.id, itemId),
        eq(wallItems.active, true),
        isNull(wallItems.archivedAt),
        gt(wallItems.priceCents, 0),
        isPublicBusiness,
      ),
    )
    .limit(1);
  if (!item) return c.json({ error: "not_found" }, 404);
  // The giver was told a city gift helps someone in that city.
  if (area !== null && !same(area, areaOf(item))) {
    return c.json({ error: "other_city" }, 422);
  }
  const cents = item.priceCents * quantity;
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
  const here = paid.filter((row) =>
    area === null ? areaOf(row) === null : same(areaOf(row), area),
  );
  if (here.length === 0)
    return c.json({ error: "too_much", remainingCents: 0 }, 409);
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
  const batchId = crypto.randomUUID();
  const made = await db
    .insert(giftApplications)
    .values(
      parts.map((part) => ({
        ...part,
        purpose: "business",
        note: `${quantity} × ${item.name} at ${item.business ?? "a business"}`,
        appliedBy: c.var.admin.email,
        batchId,
        signupId: item.signupId,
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
  // Each item belongs to the gift that pays for the start of it, so a refund
  // of that gift takes it back off the wall and its giver hears of the pickup.
  const giftAt = (offset: number) => {
    let passed = 0;
    for (const part of parts) {
      passed += part.cents;
      if (offset < passed) return part.giftId;
    }
    return parts[parts.length - 1]?.giftId ?? null;
  };
  await db.insert(wallUnits).values(
    Array.from({ length: quantity }, (_, i) => ({
      itemId,
      giftId: giftAt(i * item.priceCents),
      payCents: item.priceCents,
      batchId,
    })),
  );
  await recordAudit(
    c,
    c.var.admin.email,
    "gifts_applied_business",
    item.business ?? item.signupId,
    `${quantity} × ${item.name}, ${moneyText(cents)} from ${parts.length === 1 ? "1 gift" : `${parts.length} gifts`} (${area ?? "no city"})`,
  );
  // The business hears of it like any other cover. Neither call throws.
  const { notifications } = await readAppSettings(c.env.DATABASE_URL);
  await pushToManagers(c.env, "coveredToBusiness", item.signupId, {
    title: coverdIt("Neighbors"),
    body: `${quantity} × ${item.name} is now waiting on your wall.`,
    url: "/manage",
  });
  if (notifications.coveredEmailToBusiness) {
    await emailBusiness(c.env, item.signupId, (to) =>
      businessCovered({
        ...to,
        itemName: item.name,
        quantity,
        giver: "Neighbors, through gifts to Coverdit,",
      }),
    );
  }
  return c.json({ ok: true, gifts: parts.length, cents });
});

// Points a gift with no city at a city, or takes that back. Only a gift none
// of which has been applied, and never one whose giver chose its city.
giftsAdmin.put("/gifts/:id/city", requireAdmin, async (c) => {
  const id = c.req.param("id");
  if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
  const parsed = AssignCityRequestSchema.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
  const db = getDb(c.env.DATABASE_URL);
  const [gift] = await db
    .select({
      city: gifts.city,
      state: gifts.state,
      cityAssignedBy: gifts.cityAssignedBy,
    })
    .from(gifts)
    .where(and(eq(gifts.id, id), generalGift, eq(gifts.status, "paid")));
  if (!gift) return c.json({ error: "not_found" }, 404);
  if (gift.city && !gift.cityAssignedBy) {
    return c.json({ error: "giver_chose" }, 422);
  }
  const [used] = await db
    .select({ id: giftApplications.id })
    .from(giftApplications)
    .where(eq(giftApplications.giftId, id))
    .limit(1);
  if (used) return c.json({ error: "already_applied" }, 409);
  let to: { city: string; state: string } | null = null;
  if (parsed.data.area) {
    const asked = parsed.data.area;
    const [found] = await db
      .select({ city: signups.city, state: signups.state })
      .from(signups)
      .where(
        and(
          isPublicBusiness,
          sql`lower(trim(${signups.city})) = ${asked.city.toLowerCase()}`,
          sql`lower(trim(${signups.state})) = ${asked.state.toLowerCase()}`,
        ),
      )
      .limit(1);
    if (!found?.city || !found.state) {
      return c.json({ error: "city_not_available" }, 422);
    }
    to = { city: found.city.trim(), state: found.state.trim() };
  }
  await db
    .update(gifts)
    .set({
      city: to?.city ?? null,
      state: to?.state ?? null,
      cityAssignedBy: to ? c.var.admin.email : null,
    })
    .where(eq(gifts.id, id));
  await recordAudit(
    c,
    c.var.admin.email,
    "gift_city_set",
    id,
    to ? areaText(to) : "No city",
  );
  return c.json({ ok: true });
});

// Takes back a whole batch that covered items at a business: the items come
// off the wall and the money counts as still to apply. Refused once any of
// them is held or handed over. Returns null when the row is not such a batch.
export async function takeBackBatch(
  databaseUrl: string,
  applicationId: string,
): Promise<"done" | "in_use" | null> {
  const db = getDb(databaseUrl);
  const [row] = await db
    .select({ batchId: giftApplications.batchId })
    .from(giftApplications)
    .where(eq(giftApplications.id, applicationId));
  if (!row?.batchId) return null;
  const units = await db
    .select({
      id: wallUnits.id,
      free: sql<boolean>`(${wallUnits.status} = 'available' or (${wallUnits.status} = 'held' and ${wallUnits.heldUntil} < now()))`,
      status: wallUnits.status,
    })
    .from(wallUnits)
    .where(eq(wallUnits.batchId, row.batchId));
  if (units.some((unit) => !unit.free && unit.status !== "void")) {
    return "in_use";
  }
  // Only ones still free at this moment; a claim that got in first stops it.
  const voided = await db
    .update(wallUnits)
    .set({ status: "void" })
    .where(
      and(
        eq(wallUnits.batchId, row.batchId),
        sql`(${wallUnits.status} = 'available' or (${wallUnits.status} = 'held' and ${wallUnits.heldUntil} < now()))`,
      ),
    )
    .returning({ id: wallUnits.id });
  if (voided.length < units.filter((unit) => unit.free).length) return "in_use";
  await db
    .delete(giftApplications)
    .where(eq(giftApplications.batchId, row.batchId));
  return "done";
}
