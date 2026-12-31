import { SuggestBusinessRequestSchema } from "@coverdit/shared";
import { and, eq, gt, sql } from "drizzle-orm";
import { Hono } from "hono";
import { getDb } from "../db/client";
import { businessSuggestions } from "../db/schema";
import { type UserEnv, requireUser } from "../lib/userAuth";
import { readAppSettings } from "./appConfig";

// A signed-in person tells us about a business that should be on Coverdit.
// It only reaches an admin, on the Prospects tab, with the person's name on
// it. Nothing typed here is emailed to anyone or shown in the app.
export const suggestionRoutes = new Hono<UserEnv>();

suggestionRoutes.post("/", requireUser, async (c) => {
  const { business } = await readAppSettings(c.env.DATABASE_URL);
  if (!business.suggestionsEnabled) return c.json({ error: "not_found" }, 404);
  const parsed = SuggestBusinessRequestSchema.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
  const db = getDb(c.env.DATABASE_URL);
  const [recent] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(businessSuggestions)
    .where(
      and(
        eq(businessSuggestions.userId, c.var.user.id),
        gt(
          businessSuggestions.createdAt,
          new Date(Date.now() - 24 * 60 * 60 * 1000),
        ),
      ),
    );
  if ((recent?.count ?? 0) >= business.suggestionsPerDay) {
    return c.json({ error: "too_many" }, 429);
  }
  await db
    .insert(businessSuggestions)
    .values({ ...parsed.data, userId: c.var.user.id });
  return c.json({ ok: true }, 201);
});
