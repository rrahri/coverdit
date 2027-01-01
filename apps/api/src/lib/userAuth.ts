import { and, eq, gt, isNull } from "drizzle-orm";
import type { Context, MiddlewareHandler } from "hono";
import { getDb } from "../db/client";
import { userSessions, users } from "../db/schema";
import type { Env } from "../env";
import { randomToken, sha256Hex } from "./passwords";
import type { SessionUser } from "./persona";

export type UserEnv = {
  Bindings: Env;
  Variables: { user: SessionUser };
};

const SESSION_DAYS = 90;

export function bearerToken(c: Context): string | null {
  const match = /^Bearer (\S{20,200})$/.exec(
    c.req.header("authorization") ?? "",
  );
  return match?.[1] ?? null;
}

export async function startUserSession(env: Env, userId: string) {
  const token = randomToken();
  await getDb(env.DATABASE_URL)
    .insert(userSessions)
    .values({
      userId,
      tokenHash: await sha256Hex(token),
      expiresAt: new Date(Date.now() + SESSION_DAYS * 86_400_000),
    });
  return token;
}

// The person a request's session belongs to, or null. For routes that work signed
// out but do a little more for someone signed in.
export async function currentUser<E extends { Bindings: Env }>(
  c: Context<E>,
): Promise<SessionUser | null> {
  const token = bearerToken(c);
  if (!token) return null;
  const [row] = await getDb(c.env.DATABASE_URL)
    .select({ id: users.id, email: users.email, name: users.name })
    .from(userSessions)
    .innerJoin(users, eq(users.id, userSessions.userId))
    .where(
      and(
        eq(userSessions.tokenHash, await sha256Hex(token)),
        gt(userSessions.expiresAt, new Date()),
        isNull(users.hiddenAt),
      ),
    )
    .limit(1);
  return row ?? null;
}

// Whether whoever sent the request is a tester, who is also shown the
// businesses an admin marked as tests. Signed out, or a guest, never is.
export async function seesTests<E extends { Bindings: Env }>(
  c: Context<E>,
): Promise<boolean> {
  const token = bearerToken(c);
  if (!token) return false;
  const [row] = await getDb(c.env.DATABASE_URL)
    .select({ isTester: users.isTester })
    .from(userSessions)
    .innerJoin(users, eq(users.id, userSessions.userId))
    .where(
      and(
        eq(userSessions.tokenHash, await sha256Hex(token)),
        gt(userSessions.expiresAt, new Date()),
        isNull(users.hiddenAt),
      ),
    )
    .limit(1);
  return row?.isTester ?? false;
}

// Lets a request through only with a live session from the mobile app.
export const requireUser: MiddlewareHandler<UserEnv> = async (c, next) => {
  const user = await currentUser(c);
  if (!user) return c.json({ error: "signed_out" }, 401);
  c.set("user", user);
  await next();
};
