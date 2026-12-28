import {
  type Account,
  SignInRequestSchema,
  type SignInResponse,
} from "@coverdit/shared";
import { and, eq } from "drizzle-orm";
import { Hono } from "hono";
import { getDb } from "../db/client";
import { userIdentities, userSessions, users } from "../db/schema";
import type { Env } from "../env";
import {
  InvalidIdToken,
  type VerifiedIdentity,
  verifyIdToken,
} from "../lib/idTokens";
import { logger } from "../lib/logger";
import { sha256Hex } from "../lib/passwords";
import {
  type UserEnv,
  bearerToken,
  requireUser,
  startUserSession,
} from "../lib/userAuth";

export const auth = new Hono<UserEnv>();

const account = { id: users.id, email: users.email, name: users.name };

async function findByIdentity(env: Env, identity: VerifiedIdentity) {
  const [row] = await getDb(env.DATABASE_URL)
    .select(account)
    .from(userIdentities)
    .innerJoin(users, eq(users.id, userIdentities.userId))
    .where(
      and(
        eq(userIdentities.provider, identity.provider),
        eq(userIdentities.subject, identity.subject),
      ),
    )
    .limit(1);
  return row;
}

// The person's account, made on their first sign-in.
async function findOrCreate(
  env: Env,
  identity: VerifiedIdentity,
): Promise<Account | "email_missing" | "email_in_use"> {
  const known = await findByIdentity(env, identity);
  if (known) return known;
  if (!identity.email) return "email_missing";

  const db = getDb(env.DATABASE_URL);
  const [created] = await db
    .insert(users)
    .values({ email: identity.email, name: identity.name })
    .onConflictDoNothing()
    .returning(account);
  let user = created;
  if (!user) {
    // Someone already signed up with this email another way. Join the two only if
    // the provider can vouch that this person owns the mailbox.
    if (!identity.ownsEmail) return "email_in_use";
    [user] = await db
      .select(account)
      .from(users)
      .where(eq(users.email, identity.email))
      .limit(1);
  }
  if (!user) return "email_in_use";
  await db
    .insert(userIdentities)
    .values({
      provider: identity.provider,
      subject: identity.subject,
      userId: user.id,
    })
    .onConflictDoNothing();
  return user;
}

auth.post("/sign-in", async (c) => {
  const parsed = SignInRequestSchema.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success) return c.json({ error: "invalid_request" }, 400);

  let identity: VerifiedIdentity;
  try {
    identity = await verifyIdToken(c.env, parsed.data);
  } catch (err) {
    if (!(err instanceof InvalidIdToken)) throw err;
    logger.warn("sign_in_rejected", {
      provider: parsed.data.provider,
      reason: err.message,
    });
    return c.json({ error: "invalid_token" }, 401);
  }

  const user = await findOrCreate(c.env, identity);
  if (user === "email_missing" || user === "email_in_use") {
    return c.json({ error: user }, 409);
  }
  const body: SignInResponse = {
    token: await startUserSession(c.env, user.id),
    account: user,
  };
  return c.json(body);
});

auth.get("/me", requireUser, (c) => c.json(c.var.user));

auth.post("/sign-out", async (c) => {
  const token = bearerToken(c);
  if (token) {
    await getDb(c.env.DATABASE_URL)
      .delete(userSessions)
      .where(eq(userSessions.tokenHash, await sha256Hex(token)));
  }
  return c.json({ ok: true });
});

// Both stores require a way to delete an account from inside the app. Sign-ins and
// sessions go with it; gifts stay for the books with no link to the person.
auth.delete("/me", requireUser, async (c) => {
  await getDb(c.env.DATABASE_URL)
    .delete(users)
    .where(eq(users.id, c.var.user.id));
  logger.info("account_deleted");
  return c.json({ ok: true });
});
