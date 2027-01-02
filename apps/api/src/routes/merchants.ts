import type {
  GiftCitiesResponse,
  GivePlacesResponse,
  MerchantsResponse,
} from "@coverdit/shared";
import { pickupOpenAt } from "@coverdit/shared";
import { and, asc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import type { Context } from "hono";
import { getDb } from "../db/client";
import { signups } from "../db/schema";
import type { Env } from "../env";
import { logoBytes, logoHeaders } from "../lib/logo";
import { seesTests } from "../lib/userAuth";
import { readAppSettings } from "./appConfig";
import { listCacheControl } from "./siteSettings";
import {
  claimsNeedAccount,
  listCache,
  nameOf,
  storedPickup,
  waitingByBusiness,
} from "./wall";

// Approved partners that have a pin and have not been hidden, for the public map.
// A pin says the business is a Coverdit partner. It says nothing about what is on
// its wall right now.
export async function listMerchants(c: Context<{ Bindings: Env }>) {
  const tester = await seesTests(c);
  const rows = await getDb(c.env.DATABASE_URL)
    .select({
      id: signups.id,
      name: signups.organizationName,
      category: signups.category,
      categoryOther: signups.categoryOther,
      organizationType: signups.organizationType,
      address: signups.address,
      city: signups.city,
      state: signups.state,
      postalCode: signups.postalCode,
      latitude: signups.latitude,
      longitude: signups.longitude,
      website: signups.website,
      description: signups.description,
      logoType: signups.logoType,
      pickup: signups.pickup,
      isTest: signups.isTest,
    })
    .from(signups)
    .where(
      and(
        eq(signups.kind, "organization"),
        isNotNull(signups.approvedAt),
        tester ? undefined : eq(signups.isTest, false),
        eq(signups.showOnMap, true),
        isNull(signups.hiddenAt),
        isNotNull(signups.latitude),
        isNotNull(signups.longitude),
      ),
    )
    .orderBy(asc(signups.organizationName))
    .limit(2000);

  const waiting = await waitingByBusiness(
    c.env.DATABASE_URL,
    await claimsNeedAccount(c.env),
  );
  const now = new Date();
  const body: MerchantsResponse = {
    merchants: rows.map((row) => ({
      id: row.id,
      name: nameOf(row.name, row.isTest),
      category: row.category ?? "other",
      categoryOther: row.categoryOther,
      givesForFree: row.organizationType === "gives_for_free",
      address: row.address ?? "",
      city: row.city ?? "",
      state: row.state ?? "",
      postalCode: row.postalCode ?? "",
      latitude: row.latitude as number,
      longitude: row.longitude as number,
      website: row.website,
      description: row.description,
      logoUrl: row.logoType ? `/partners/${row.id}/logo` : null,
      available: waiting.get(row.id) ?? 0,
      openNow: pickupOpenAt(storedPickup(row.pickup), now),
      test: row.isTest,
    })),
  };
  await listCache(c, tester);
  return c.json(body);
}

// The places on the app's Give tab. One that is approved and has something a giver
// can pay for can be chosen. The rest are "coming soon": a name, a town and its
// logo, no wall, and only while an admin leaves that switched on. A group that
// gives for free never has anything to pay for, so it is not kept waiting there.
export async function listGivePlaces(c: Context<{ Bindings: Env }>) {
  const tester = await seesTests(c);
  const { business } = await readAppSettings(c.env.DATABASE_URL);
  // Written out by name: inside a query on one table, a column is otherwise named
  // without its table, and "id" here would mean the item's own.
  const coverable = sql<number>`(
    select count(*)::int from wall_items i
    where i.signup_id = signups.id
      and i.active
      and i.archived_at is null
      and i.price_cents > 0
  )`;
  // Items with no price yet, which people can ask the business to price.
  const hoped = sql<number>`(
    select count(*)::int from wall_items i
    where i.signup_id = signups.id
      and i.active
      and i.archived_at is null
      and i.price_pending
  )`;
  const { wall: wallRules } = await readAppSettings(c.env.DATABASE_URL);
  const rows = await getDb(c.env.DATABASE_URL)
    .select({
      id: signups.id,
      name: signups.organizationName,
      city: signups.city,
      state: signups.state,
      organizationType: signups.organizationType,
      approvedAt: signups.approvedAt,
      logoType: signups.logoType,
      isTest: signups.isTest,
      coverable,
      hoped,
    })
    .from(signups)
    .where(
      and(
        eq(signups.kind, "organization"),
        isNull(signups.hiddenAt),
        tester ? undefined : eq(signups.isTest, false),
      ),
    )
    .orderBy(asc(signups.organizationName))
    .limit(2000);
  const places = rows
    .map((row) => {
      const ready = row.approvedAt !== null && row.coverable > 0;
      return {
        id: row.id,
        name: nameOf(row.name, row.isTest),
        city: row.city ?? "",
        state: row.state ?? "",
        logoUrl: !row.logoType
          ? null
          : row.approvedAt
            ? `/partners/${row.id}/logo`
            : `/give/places/${row.id}/logo`,
        ready,
        // Only a wall the public can open has anything to ask for.
        hoped:
          row.approvedAt !== null && wallRules.itemInterestEnabled
            ? row.hoped
            : 0,
        test: row.isTest,
        free: row.organizationType === "gives_for_free",
      };
    })
    .filter(
      (place) =>
        place.name &&
        (place.ready ||
          place.hoped > 0 ||
          (business.comingSoonOnGive && !place.free)),
    )
    .map(({ free: _free, ...place }) => place)
    .sort((a, b) => Number(b.ready) - Number(a.ready));
  const body: GivePlacesResponse = { places };
  await listCache(c, tester);
  return c.json(body);
}

// The cities a gift that is not tied to one place can be given to: wherever an
// approved business is. Empty when an admin has switched the choice off.
export async function listGiveCities(c: Context<{ Bindings: Env }>) {
  const { payments } = await readAppSettings(c.env.DATABASE_URL);
  const rows = payments.cityChoiceEnabled
    ? await getDb(c.env.DATABASE_URL)
        .select({ city: signups.city, state: signups.state })
        .from(signups)
        .where(
          and(
            eq(signups.kind, "organization"),
            isNotNull(signups.approvedAt),
            isNull(signups.hiddenAt),
            // A test business never makes its city one to give to.
            eq(signups.isTest, false),
          ),
        )
        .limit(2000)
    : [];
  // One spelling of each city, whatever case each business typed it in.
  const seen = new Map<string, { city: string; state: string }>();
  for (const row of rows) {
    const city = row.city?.trim();
    const state = row.state?.trim();
    if (!city || !state) continue;
    const key = `${city}|${state}`.toLowerCase();
    if (!seen.has(key)) seen.set(key, { city, state });
  }
  const body: GiftCitiesResponse = {
    cities: [...seen.values()].sort(
      (a, b) => a.state.localeCompare(b.state) || a.city.localeCompare(b.city),
    ),
  };
  c.header("Cache-Control", await listCacheControl(c.env.DATABASE_URL));
  return c.json(body);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// The logo of a place shown as "coming soon", which is not approved yet and so
// is not served with the partners' logos. Only while an admin leaves "coming
// soon" switched on, and never for a sign-up that is hidden or gives for free.
export async function getGivePlaceLogo(c: Context<{ Bindings: Env }>) {
  const id = c.req.param("id") ?? "";
  if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
  const { business } = await readAppSettings(c.env.DATABASE_URL);
  if (!business.comingSoonOnGive) return c.json({ error: "not_found" }, 404);
  const [row] = await getDb(c.env.DATABASE_URL)
    .select({
      data: signups.logoData,
      key: signups.logoKey,
      type: signups.logoType,
      name: signups.organizationName,
      organizationType: signups.organizationType,
    })
    .from(signups)
    .where(
      and(
        eq(signups.id, id),
        eq(signups.kind, "organization"),
        isNull(signups.hiddenAt),
      ),
    )
    .limit(1);
  if (!row?.name || row.organizationType === "gives_for_free") {
    return c.json({ error: "not_found" }, 404);
  }
  const logo = await logoBytes(c.env, row);
  if (!logo) return c.json({ error: "not_found" }, 404);
  return c.body(
    logo.bytes,
    200,
    logoHeaders(logo.type, "public, max-age=3600"),
  );
}
