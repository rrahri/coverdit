import type { PartnersResponse } from "@coverdit/shared";
import { and, asc, eq, isNotNull, isNull } from "drizzle-orm";
import type { Context } from "hono";
import { getDb } from "../db/client";
import { signups } from "../db/schema";
import type { Env } from "../env";
import { listCacheControl } from "./siteSettings";

// Only organizations that someone has approved, and that sent a logo, are public.
const isPublicPartner = and(
  eq(signups.kind, "organization"),
  isNotNull(signups.approvedAt),
  isNotNull(signups.logoData),
  isNull(signups.hiddenAt),
);

// Names and logo addresses for the logo strip on the home page.
export async function listPartners(c: Context<{ Bindings: Env }>) {
  const rows = await getDb(c.env.DATABASE_URL)
    .select({ id: signups.id, name: signups.organizationName })
    .from(signups)
    .where(isPublicPartner)
    .orderBy(asc(signups.approvedAt))
    .limit(60);

  const body: PartnersResponse = {
    partners: rows.map((row) => ({
      name: row.name ?? "",
      logoUrl: `/partners/${row.id}/logo`,
    })),
  };
  c.header("Cache-Control", await listCacheControl(c.env.DATABASE_URL));
  return c.json(body);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// One approved logo, as a picture. Unapproved or unknown ids look the same: 404.
export async function getPartnerLogo(c: Context<{ Bindings: Env }>) {
  const id = c.req.param("id") ?? "";
  if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);

  const [row] = await getDb(c.env.DATABASE_URL)
    .select({ data: signups.logoData, type: signups.logoType })
    .from(signups)
    .where(and(eq(signups.id, id), isPublicPartner))
    .limit(1);
  if (!row?.data || !row.type) return c.json({ error: "not_found" }, 404);

  const bytes = Uint8Array.from(atob(row.data), (ch) => ch.charCodeAt(0));
  return c.body(bytes, 200, {
    "Content-Type": row.type,
    "Cache-Control": "public, max-age=3600",
    // The bytes came from a stranger. Never let a browser guess another type.
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'",
  });
}
