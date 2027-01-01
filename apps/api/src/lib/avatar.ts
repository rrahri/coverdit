import { type Avatar, WALL_MEDIA_TYPES } from "@coverdit/shared";
import { and, eq, isNull } from "drizzle-orm";
import type { Context } from "hono";
import { getDb } from "../db/client";
import { users } from "../db/schema";
import type { Env } from "../env";
import { serveMedia } from "../routes/wall";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// A person's picture as the app and website are told of it, or null.
export function avatarOf(
  key: string | null,
  type: string | null,
): Avatar | null {
  const kind = WALL_MEDIA_TYPES[type as keyof typeof WALL_MEDIA_TYPES];
  return key && kind ? { kind, url: `/avatars/${key}` } : null;
}

// Serves a picture only when it is the current picture of an account that is
// not hidden, since the bucket also holds private files. The key is random and
// changes with every upload, so a copy can be kept for good.
export async function getAvatar(c: Context<{ Bindings: Env }>) {
  const key = c.req.param("key") ?? "";
  if (!UUID.test(key) || !c.env.MEDIA) {
    return c.json({ error: "not_found" }, 404);
  }
  const [row] = await getDb(c.env.DATABASE_URL)
    .select({ type: users.avatarType })
    .from(users)
    .where(and(eq(users.avatarKey, key), isNull(users.hiddenAt)))
    .limit(1);
  if (!row?.type) return c.json({ error: "not_found" }, 404);
  return serveMedia(c, key, row.type, "public, max-age=31536000, immutable");
}
