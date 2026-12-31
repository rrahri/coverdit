import type { GivePlacesResponse, MerchantsResponse } from "@coverdit/shared";
import { and, asc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import type { Context } from "hono";
import { getDb } from "../db/client";
import { signups } from "../db/schema";
import type { Env } from "../env";
import { readAppSettings } from "./appConfig";
import { listCacheControl } from "./siteSettings";
import { waitingByBusiness } from "./wall";

// Approved partners that have a pin and have not been hidden, for the public map.
// A pin says the business is a Coverdit partner. It says nothing about what is on
// its wall right now.
export async function listMerchants(c: Context<{ Bindings: Env }>) {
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
    })
    .from(signups)
    .where(
      and(
        eq(signups.kind, "organization"),
        isNotNull(signups.approvedAt),
        eq(signups.showOnMap, true),
        isNull(signups.hiddenAt),
        isNotNull(signups.latitude),
        isNotNull(signups.longitude),
      ),
    )
    .orderBy(asc(signups.organizationName))
    .limit(2000);

  const waiting = await waitingByBusiness(c.env.DATABASE_URL);
  const body: MerchantsResponse = {
    merchants: rows.map((row) => ({
      id: row.id,
      name: row.name ?? "",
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
    })),
  };
  c.header("Cache-Control", await listCacheControl(c.env.DATABASE_URL));
  return c.json(body);
}

// The places on the app's Give tab. One that is approved and has something a giver
// can pay for can be chosen. The rest are "coming soon": a name and a town, no
// logo and no wall, and only while an admin leaves that switched on. A group that
// gives for free never has anything to pay for, so it is not kept waiting there.
export async function listGivePlaces(c: Context<{ Bindings: Env }>) {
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
  const rows = await getDb(c.env.DATABASE_URL)
    .select({
      id: signups.id,
      name: signups.organizationName,
      city: signups.city,
      state: signups.state,
      organizationType: signups.organizationType,
      approvedAt: signups.approvedAt,
      logoType: signups.logoType,
      coverable,
    })
    .from(signups)
    .where(and(eq(signups.kind, "organization"), isNull(signups.hiddenAt)))
    .orderBy(asc(signups.organizationName))
    .limit(2000);
  const places = rows
    .map((row) => {
      const ready = row.approvedAt !== null && row.coverable > 0;
      return {
        id: row.id,
        name: row.name ?? "",
        city: row.city ?? "",
        state: row.state ?? "",
        logoUrl:
          row.approvedAt && row.logoType ? `/partners/${row.id}/logo` : null,
        ready,
        free: row.organizationType === "gives_for_free",
      };
    })
    .filter(
      (place) =>
        place.name &&
        (place.ready || (business.comingSoonOnGive && !place.free)),
    )
    .map(({ free: _free, ...place }) => place)
    .sort((a, b) => Number(b.ready) - Number(a.ready));
  const body: GivePlacesResponse = { places };
  c.header("Cache-Control", await listCacheControl(c.env.DATABASE_URL));
  return c.json(body);
}
