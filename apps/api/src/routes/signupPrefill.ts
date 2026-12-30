import {
  SignupPrefillRequestSchema,
  type SignupPrefillResponse,
  type SignupPrefillStatus,
} from "@coverdit/shared";
import { and, eq, gt, lt, sql } from "drizzle-orm";
import type { Context } from "hono";
import { getDb } from "../db/client";
import { prefillRequests } from "../db/schema";
import type { Env } from "../env";
import { sha256Hex } from "../lib/passwords";
import { prefillFromWebsite } from "../lib/prefill";
import { readAppSettings } from "./appConfig";

// How many websites one visitor may have read in an hour. Reading one costs money,
// so this and the admin's daily limit keep a script from running up a bill.
const PER_VISITOR_PER_HOUR = 5;
const HOUR_MS = 3_600_000;

type Ctx = Context<{ Bindings: Env }>;

async function available(c: Ctx) {
  const { business } = await readAppSettings(c.env.DATABASE_URL);
  return {
    business,
    enabled: Boolean(c.env.OPENROUTER_API_KEY) && business.prefillEnabled,
  };
}

// The sign-up forms ask this before offering "fill it in from my website".
export async function getSignupPrefillStatus(c: Ctx) {
  const { enabled } = await available(c);
  c.header("Cache-Control", "public, max-age=60");
  return c.json({ enabled } satisfies SignupPrefillStatus);
}

// Reads a business's website and suggests what to put in the sign-up form.
export async function createSignupPrefill(c: Ctx) {
  const { business, enabled } = await available(c);
  if (!enabled) return c.json({ error: "prefill_off" }, 503);
  const parsed = SignupPrefillRequestSchema.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
  // People type "cornercafe.com"; treat that as a secure address.
  const url = /^https?:\/\//i.test(parsed.data.url)
    ? parsed.data.url
    : `https://${parsed.data.url}`;

  const db = getDb(c.env.DATABASE_URL);
  const now = Date.now();
  const visitorHash = await sha256Hex(
    `prefill:${c.req.header("cf-connecting-ip") ?? "unknown"}`,
  );
  const [counts] = await db
    .select({
      day: sql<number>`count(*)::int`,
      mine: sql<number>`(count(*) filter (where ${and(
        eq(prefillRequests.visitorHash, visitorHash),
        gt(prefillRequests.createdAt, new Date(now - HOUR_MS)),
      )}))::int`,
    })
    .from(prefillRequests)
    .where(gt(prefillRequests.createdAt, new Date(now - 24 * HOUR_MS)));
  if (
    (counts?.mine ?? 0) >= PER_VISITOR_PER_HOUR ||
    (counts?.day ?? 0) >= business.prefillDailyLimit
  ) {
    return c.json({ error: "too_many" }, 429);
  }
  await db.insert(prefillRequests).values({ visitorHash });
  await db
    .delete(prefillRequests)
    .where(lt(prefillRequests.createdAt, new Date(now - 48 * HOUR_MS)));

  const result = await prefillFromWebsite(c.env, url, business.prefillModel);
  if (!result.ok) {
    return c.json(
      { error: result.reason },
      result.reason === "failed" ? 502 : 422,
    );
  }
  return c.json({
    suggestion: result.suggestion,
  } satisfies SignupPrefillResponse);
}
