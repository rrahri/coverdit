import {
  type AppConfig,
  type AppSettings,
  AppSettingsSchema,
  DEFAULT_APP_SETTINGS,
} from "@coverdit/shared";
import { eq } from "drizzle-orm";
import type { Context } from "hono";
import { getDb } from "../db/client";
import { settings } from "../db/schema";
import type { Env } from "../env";
import { brandLogoUrl } from "./brand";

export const APP_SETTINGS_KEY = "app";

// The saved settings, or the defaults if nothing valid has been saved yet.
export async function readAppSettings(
  databaseUrl: string,
): Promise<AppSettings> {
  const [row] = await getDb(databaseUrl)
    .select({ value: settings.value })
    .from(settings)
    .where(eq(settings.key, APP_SETTINGS_KEY))
    .limit(1);
  const parsed = AppSettingsSchema.safeParse(row?.value);
  return parsed.success ? parsed.data : DEFAULT_APP_SETTINGS;
}

const orNull = (value?: string) => value?.trim() || null;

// The app asks for this at launch. Nothing here is secret.
export async function getAppConfig(c: Context<{ Bindings: Env }>) {
  const body: AppConfig = {
    settings: await readAppSettings(c.env.DATABASE_URL),
    stripePublishableKey: orNull(c.env.STRIPE_PUBLISHABLE_KEY),
    googleWebClientId: orNull(c.env.GOOGLE_WEB_CLIENT_ID),
    googleIosClientId: orNull(c.env.GOOGLE_IOS_CLIENT_ID),
    brandLogoUrl: await brandLogoUrl(c.env.DATABASE_URL),
  };
  c.header("Cache-Control", "public, max-age=60");
  return c.json(body);
}
