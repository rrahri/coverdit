import {
  DEFAULT_SITE_SETTINGS,
  type SiteMotion,
  type SiteSettings,
  SiteSettingsSchema,
} from "@coverdit/shared";
import { eq } from "drizzle-orm";
import type { Context } from "hono";
import { getDb } from "../db/client";
import { settings } from "../db/schema";
import type { Env } from "../env";
import { readAppSettings } from "./appConfig";

export const SITE_SETTINGS_KEY = "site";

// The saved settings, or the defaults if nothing valid has been saved yet.
export async function readSiteSettings(
  databaseUrl: string,
): Promise<SiteSettings> {
  const [row] = await getDb(databaseUrl)
    .select({ value: settings.value })
    .from(settings)
    .where(eq(settings.key, SITE_SETTINGS_KEY))
    .limit(1);
  const parsed = SiteSettingsSchema.safeParse(row?.value);
  return parsed.success ? parsed.data : DEFAULT_SITE_SETTINGS;
}

// The caching rule for the public lists of places and partners, from the admin's
// setting. With 0 nothing is kept, so a change an admin makes shows on the next load.
export async function listCacheControl(databaseUrl: string): Promise<string> {
  const { listCacheSeconds } = await readSiteSettings(databaseUrl);
  return listCacheSeconds > 0
    ? `public, max-age=${listCacheSeconds}`
    : "no-store";
}

// What the public website may see. A trust signal that is switched off is sent
// empty, so a draft an admin is still writing never leaves the admin portal.
export async function getSiteSettings(c: Context<{ Bindings: Env }>) {
  const saved = await readSiteSettings(c.env.DATABASE_URL);
  const body: SiteSettings = {
    contactEmail: saved.contactEmail,
    about: saved.about,
    team: saved.team,
    teamIntro: saved.teamIntro,
    teamVideos: saved.teamVideos,
    teamPhotoOpacity: saved.teamPhotoOpacity,
    teamPhotoScrim: saved.teamPhotoScrim,
    teamBioLines: saved.teamBioLines,
    teamCardWidth: saved.teamCardWidth,
    listCacheSeconds: saved.listCacheSeconds,
    trust: saved.trust.map((signal) =>
      signal.enabled ? signal : { enabled: false, title: "", text: "" },
    ),
  };
  // How the website moves is the admin's, kept with the app's settings.
  const { motion, loading, signIn } = await readAppSettings(c.env.DATABASE_URL);
  const moves: SiteMotion = {
    enabled: motion.enabled && motion.webEnabled,
    speed: motion.speed,
    style: motion.style,
    holdToCreate: motion.holdToCreate,
    softPictures: loading.softPictures,
    retrySeconds: loading.retryCountdown ? loading.retrySeconds : 0,
    passwordReset: signIn.passwordResetEnabled,
  };
  c.header("Cache-Control", "public, max-age=60");
  return c.json({ ...body, motion: moves });
}
