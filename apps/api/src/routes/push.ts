import { PushTokenInputSchema } from "@coverdit/shared";
import { and, desc, eq, notInArray } from "drizzle-orm";
import { Hono } from "hono";
import { getDb } from "../db/client";
import { pushTokens } from "../db/schema";
import { type UserEnv, requireUser } from "../lib/userAuth";

// A person may have notifications on for a few phones; older ones drop off.
const MAX_PHONES = 5;

export const pushRoutes = new Hono<UserEnv>();

// The app calls this when notifications are turned on, and again each time it
// opens, so the address stays current. A phone belongs to whoever signed in last.
pushRoutes.put("/token", requireUser, async (c) => {
  const parsed = PushTokenInputSchema.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
  const db = getDb(c.env.DATABASE_URL);
  const userId = c.var.user.id;
  const now = new Date();
  await db
    .insert(pushTokens)
    .values({ userId, ...parsed.data })
    .onConflictDoUpdate({
      target: pushTokens.token,
      set: { userId, platform: parsed.data.platform, updatedAt: now },
    });
  const keep = await db
    .select({ id: pushTokens.id })
    .from(pushTokens)
    .where(eq(pushTokens.userId, userId))
    .orderBy(desc(pushTokens.updatedAt))
    .limit(MAX_PHONES);
  await db.delete(pushTokens).where(
    and(
      eq(pushTokens.userId, userId),
      notInArray(
        pushTokens.id,
        keep.map((row) => row.id),
      ),
    ),
  );
  return c.json({ ok: true });
});

// Called when someone turns notifications off or signs out on that phone.
pushRoutes.delete("/token", requireUser, async (c) => {
  const parsed = PushTokenInputSchema.pick({ token: true }).safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
  await getDb(c.env.DATABASE_URL)
    .delete(pushTokens)
    .where(
      and(
        eq(pushTokens.userId, c.var.user.id),
        eq(pushTokens.token, parsed.data.token),
      ),
    );
  return c.json({ ok: true });
});
