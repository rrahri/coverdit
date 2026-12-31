import {
  type BrandLogo,
  BrandLogoSchema,
  EmailLogoTypeSchema,
} from "@coverdit/shared";
import { eq } from "drizzle-orm";
import { type Context, Hono } from "hono";
import { getDb } from "../db/client";
import { settings } from "../db/schema";
import type { Env } from "../env";
import { type AdminEnv, recordAudit, requireAdmin } from "../lib/adminAuth";
import { logoHeaders } from "../lib/logo";
import { readAppSettings } from "./appConfig";
import { forgetFile, looksLike } from "./business";

// The brand's own logo, when an admin has uploaded one in place of the picture
// that ships with the website. It is a file in the MEDIA bucket; this row says
// which. PNG or JPEG only, because the same picture goes in every email.
export const BRAND_SETTINGS_KEY = "brand";
type Brand = BrandLogo;

async function readBrand(databaseUrl: string): Promise<Brand | null> {
  const [row] = await getDb(databaseUrl)
    .select({ value: settings.value })
    .from(settings)
    .where(eq(settings.key, BRAND_SETTINGS_KEY))
    .limit(1);
  const parsed = BrandLogoSchema.safeParse(row?.value);
  return parsed.success ? parsed.data : null;
}

// Where the app finds an uploaded logo, or null while the built-in one is in
// use. The address changes with each upload, so a phone never shows an old copy.
export async function brandLogoUrl(databaseUrl: string) {
  const brand = await readBrand(databaseUrl);
  return brand ? `/wordmark.png?v=${brand.logoKey.slice(0, 8)}` : null;
}

// The logo, at the address every page and email already uses. An uploaded one
// is served from the bucket; otherwise, or if its file is missing, the picture
// that ships with the website.
export async function getBrandLogo(c: Context<{ Bindings: Env }>) {
  const brand = await readBrand(c.env.DATABASE_URL).catch(() => null);
  const file = brand ? await c.env.MEDIA?.get(brand.logoKey) : null;
  if (!brand || !file) return c.env.ASSETS.fetch(c.req.raw);
  return c.body(
    await file.arrayBuffer(),
    200,
    logoHeaders(brand.logoType, "public, max-age=300"),
  );
}

export const brandAdmin = new Hono<AdminEnv>();

// Whether an uploaded logo is in use.
brandAdmin.get("/brand-logo", requireAdmin, async (c) =>
  c.json({ custom: (await readBrand(c.env.DATABASE_URL)) !== null }),
);

// Replaces the logo everywhere. The picture is the request body; what it really
// is comes from its first bytes, never from what the browser says.
brandAdmin.put("/brand-logo", requireAdmin, async (c) => {
  const bucket = c.env.MEDIA;
  if (!bucket) return c.json({ error: "media_off" }, 503);
  const { business } = await readAppSettings(c.env.DATABASE_URL);
  const maxBytes = business.maxLogoMb * 1024 * 1024;
  const tooBig = () => c.json({ error: "media_too_big", maxBytes }, 413);
  if (Number(c.req.header("content-length") ?? 0) > maxBytes) return tooBig();
  const bytes = new Uint8Array(await c.req.arrayBuffer());
  if (bytes.byteLength > maxBytes) return tooBig();
  const type = EmailLogoTypeSchema.options.find(
    (kind) => bytes.byteLength >= 16 && looksLike(kind, bytes),
  );
  if (!type) return c.json({ error: "media_type_not_allowed" }, 415);

  const before = await readBrand(c.env.DATABASE_URL);
  const value: Brand = { logoKey: crypto.randomUUID(), logoType: type };
  await bucket.put(value.logoKey, bytes, {
    httpMetadata: { contentType: type },
  });
  const updatedBy = c.var.admin.email;
  await getDb(c.env.DATABASE_URL)
    .insert(settings)
    .values({ key: BRAND_SETTINGS_KEY, value, updatedBy })
    .onConflictDoUpdate({
      target: settings.key,
      set: { value, updatedBy, updatedAt: new Date() },
    });
  await forgetFile(bucket, before?.logoKey ?? null);
  await recordAudit(c, updatedBy, "brand_logo_set");
  return c.json({ custom: true });
});

// Goes back to the logo that ships with the website.
brandAdmin.delete("/brand-logo", requireAdmin, async (c) => {
  const before = await readBrand(c.env.DATABASE_URL);
  if (!before) return c.json({ custom: false });
  await getDb(c.env.DATABASE_URL)
    .delete(settings)
    .where(eq(settings.key, BRAND_SETTINGS_KEY));
  await forgetFile(c.env.MEDIA, before.logoKey);
  await recordAudit(c, c.var.admin.email, "brand_logo_removed");
  return c.json({ custom: false });
});
