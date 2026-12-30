import type { MerchantsResponse } from "@coverdit/shared";
import { and, asc, eq, isNotNull, isNull } from "drizzle-orm";
import type { Context } from "hono";
import { getDb } from "../db/client";
import { signups } from "../db/schema";
import type { Env } from "../env";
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
