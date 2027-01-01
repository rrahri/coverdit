import {
  AccountChoicesSchema,
  ForgotPasswordRequestSchema,
  HANDLES_KEPT,
  RedeemInviteRequestSchema,
  ResetPasswordRequestSchema,
  type SignInRequest,
  SignInRequestSchema,
  type SignInResponse,
  WALL_MEDIA_TYPES,
  type WallMediaType,
  emailSuggestion,
  handleKey,
  resetLink,
} from "@coverdit/shared";
import { and, eq, gt, isNull, ne, sql } from "drizzle-orm";
import { Hono } from "hono";
import { getDb } from "../db/client";
import {
  passwordResets,
  userIdentities,
  userPasswords,
  userSessions,
  users,
} from "../db/schema";
import type { Env } from "../env";
import { emailProvider, sendEmail } from "../lib/email";
import { passwordReset } from "../lib/emails/passwordReset";
import {
  InvalidIdToken,
  type VerifiedIdentity,
  verifyIdToken,
} from "../lib/idTokens";
import { redeemInvite } from "../lib/invites";
import { logger } from "../lib/logger";
import {
  hashPassword,
  randomToken,
  sha256Hex,
  verifyPassword,
} from "../lib/passwords";
import { type SessionUser, withPersona } from "../lib/persona";
import {
  type UserEnv,
  bearerToken,
  requireUser,
  startUserSession,
} from "../lib/userAuth";
import { readAppSettings } from "./appConfig";
import { forgetFile, looksLike } from "./business";
import { readSiteSettings } from "./siteSettings";

export const auth = new Hono<UserEnv>();

const account = { id: users.id, email: users.email, name: users.name };

// True when an admin has put this account away. Asked only after the person has
// proved who they are, so it tells a stranger nothing.
async function isHidden(env: Env, userId: string): Promise<boolean> {
  const [row] = await getDb(env.DATABASE_URL)
    .select({ hiddenAt: users.hiddenAt })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return Boolean(row?.hiddenAt);
}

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
): Promise<SessionUser | "email_missing" | "email_in_use"> {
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
    // Anyone could have set a password on this address before its owner arrived.
    // The owner is here now, so that password and its sessions stop working.
    if (user) {
      const removed = await db
        .delete(userPasswords)
        .where(eq(userPasswords.userId, user.id))
        .returning({ userId: userPasswords.userId });
      if (removed.length > 0) {
        await db.delete(userSessions).where(eq(userSessions.userId, user.id));
        logger.info("password_removed_on_join");
      }
    }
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

const MAX_FAILED_ATTEMPTS = 5;
const LOCK_MINUTES = 15;

type PasswordSignIn = Extract<SignInRequest, { provider: "password" }>;

async function createWithPassword(
  env: Env,
  request: PasswordSignIn,
): Promise<SessionUser | "email_in_use"> {
  const db = getDb(env.DATABASE_URL);
  const { hash, salt } = await hashPassword(request.password);
  const [user] = await db
    .insert(users)
    .values({ email: request.email, name: request.name ?? null })
    .onConflictDoNothing()
    .returning(account);
  // Never add a password to an account that exists: the email is unchecked, so that
  // would hand the account to whoever typed it.
  if (!user) return "email_in_use";
  await db
    .insert(userPasswords)
    .values({ userId: user.id, passwordHash: hash, passwordSalt: salt });
  return user;
}

async function checkPassword(
  env: Env,
  request: PasswordSignIn,
): Promise<SessionUser | null> {
  const db = getDb(env.DATABASE_URL);
  const [row] = await db
    .select({
      ...account,
      passwordHash: userPasswords.passwordHash,
      passwordSalt: userPasswords.passwordSalt,
      failedAttempts: userPasswords.failedAttempts,
      lockedUntil: userPasswords.lockedUntil,
    })
    .from(userPasswords)
    .innerJoin(users, eq(users.id, userPasswords.userId))
    .where(eq(users.email, request.email))
    .limit(1);

  if (!row || (row.lockedUntil && row.lockedUntil > new Date())) {
    // Spend the same time as a real check, so timing does not show which emails exist.
    await hashPassword(request.password);
    return null;
  }
  const { passwordHash, passwordSalt, failedAttempts, lockedUntil, ...user } =
    row;
  if (!(await verifyPassword(request.password, passwordHash, passwordSalt))) {
    const failed = failedAttempts + 1;
    const lock = failed >= MAX_FAILED_ATTEMPTS;
    await db
      .update(userPasswords)
      .set({
        failedAttempts: lock ? 0 : failed,
        lockedUntil: lock ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null,
      })
      .where(eq(userPasswords.userId, user.id));
    if (lock) logger.warn("password_locked");
    return null;
  }
  if (failedAttempts > 0 || lockedUntil) {
    await db
      .update(userPasswords)
      .set({ failedAttempts: 0, lockedUntil: null })
      .where(eq(userPasswords.userId, user.id));
  }
  return user;
}

auth.post("/sign-in", async (c) => {
  const parsed = SignInRequestSchema.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success) return c.json({ error: "invalid_request" }, 400);

  if (parsed.data.provider === "password") {
    // A new account with a mistyped address could never get an email.
    if (parsed.data.create && emailSuggestion(parsed.data.email)) {
      return c.json({ error: "invalid_request" }, 400);
    }
    const found = parsed.data.create
      ? await createWithPassword(c.env, parsed.data)
      : await checkPassword(c.env, parsed.data);
    if (found === "email_in_use") return c.json({ error: found }, 409);
    // One answer for a wrong password, an unknown email and a locked account.
    if (!found) return c.json({ error: "invalid_credentials" }, 401);
    if (await isHidden(c.env, found.id)) {
      return c.json({ error: "account_hidden" }, 403);
    }
    const body: SignInResponse = {
      token: await startUserSession(c.env, found.id),
      account: await withPersona(c.env.DATABASE_URL, found),
    };
    return c.json(body);
  }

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
  if (await isHidden(c.env, user.id)) {
    return c.json({ error: "account_hidden" }, 403);
  }
  const body: SignInResponse = {
    token: await startUserSession(c.env, user.id),
    account: await withPersona(c.env.DATABASE_URL, user),
  };
  return c.json(body);
});

// Someone an admin invited to run a business's wall sets up their sign-in with the
// one-time code they were sent or given.
auth.post("/invite", async (c) => {
  const parsed = RedeemInviteRequestSchema.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
  const result = await redeemInvite(c.env, parsed.data);
  if (!result.ok) {
    const status =
      result.reason === "sign_in_as_usual"
        ? 409
        : result.reason === "account_hidden"
          ? 403
          : 401;
    return c.json({ error: result.reason }, status);
  }
  const body: SignInResponse = {
    token: await startUserSession(c.env, result.account.id),
    account: await withPersona(c.env.DATABASE_URL, result.account),
  };
  return c.json(body);
});

// "Forgot your password?" Whoever holds the address gets a link to choose a new
// one. The answer is the same whether or not the address has an account, and the
// email goes out after it, so neither the words nor the wait say which. Only an
// account that already has a password gets a link: one made with Apple or Google
// has none to replace.
auth.post("/forgot", async (c) => {
  const parsed = ForgotPasswordRequestSchema.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
  const { signIn } = await readAppSettings(c.env.DATABASE_URL);
  if (!signIn.passwordResetEnabled || !emailProvider(c.env)) {
    return c.json({ error: "reset_off" }, 503);
  }
  const sending = sendResetLink(c.env, parsed.data.email, signIn).catch(() =>
    logger.error("password_reset_failed"),
  );
  try {
    c.executionCtx.waitUntil(sending);
  } catch {
    // No background to hand it to (tests): finish it here.
    await sending;
  }
  return c.json({ ok: true });
});

async function sendResetLink(
  env: Env,
  email: string,
  rules: { resetMinutes: number; resetsPerDay: number },
) {
  const db = getDb(env.DATABASE_URL);
  const [found] = await db
    .select({ id: users.id, hiddenAt: users.hiddenAt })
    .from(userPasswords)
    .innerJoin(users, eq(users.id, userPasswords.userId))
    .where(eq(users.email, email))
    .limit(1);
  if (!found || found.hiddenAt) return;
  // A few a day, so nobody's inbox can be filled by a stranger.
  const [sent] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(passwordResets)
    .where(
      and(
        eq(passwordResets.userId, found.id),
        gt(passwordResets.createdAt, new Date(Date.now() - 86_400_000)),
      ),
    );
  if ((sent?.count ?? 0) >= rules.resetsPerDay) return;
  const token = randomToken();
  const [row] = await db
    .insert(passwordResets)
    .values({
      userId: found.id,
      tokenHash: await sha256Hex(token),
      expiresAt: new Date(Date.now() + rules.resetMinutes * 60_000),
    })
    .returning({ id: passwordResets.id });
  const site = await readSiteSettings(env.DATABASE_URL);
  const ok = await sendEmail(
    env,
    passwordReset({
      to: email,
      link: resetLink(token),
      minutes: rules.resetMinutes,
      contactEmail: site.contactEmail,
    }),
  );
  // A link nobody received is not counted against the day.
  if (!ok && row) {
    await db.delete(passwordResets).where(eq(passwordResets.id, row.id));
  }
}

// The link from the email and a new password. It works once, signs the person in
// here and signs every other phone and browser out.
auth.post("/reset", async (c) => {
  const parsed = ResetPasswordRequestSchema.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
  const db = getDb(c.env.DATABASE_URL);
  // Claimed in one step, so two people with the same link cannot both use it.
  const [claimed] = await db
    .update(passwordResets)
    .set({ usedAt: new Date() })
    .where(
      and(
        eq(passwordResets.tokenHash, await sha256Hex(parsed.data.token)),
        isNull(passwordResets.usedAt),
        gt(passwordResets.expiresAt, new Date()),
      ),
    )
    .returning({ userId: passwordResets.userId });
  if (!claimed) return c.json({ error: "invalid_link" }, 401);
  const [user] = await db
    .select(account)
    .from(users)
    .where(eq(users.id, claimed.userId))
    .limit(1);
  if (!user) return c.json({ error: "invalid_link" }, 401);
  if (await isHidden(c.env, user.id)) {
    return c.json({ error: "account_hidden" }, 403);
  }
  const { hash, salt } = await hashPassword(parsed.data.password);
  // Only ever replaces a password. An account that has since joined with Apple
  // or Google has none, and does not get one this way.
  const changed = await db
    .update(userPasswords)
    .set({
      passwordHash: hash,
      passwordSalt: salt,
      failedAttempts: 0,
      lockedUntil: null,
    })
    .where(eq(userPasswords.userId, user.id))
    .returning({ userId: userPasswords.userId });
  if (changed.length === 0) return c.json({ error: "invalid_link" }, 401);
  // Any other link still out there stops working, and so does every sign-in.
  await db
    .update(passwordResets)
    .set({ usedAt: new Date() })
    .where(
      and(eq(passwordResets.userId, user.id), isNull(passwordResets.usedAt)),
    );
  await db.delete(userSessions).where(eq(userSessions.userId, user.id));
  logger.info("password_reset");
  const body: SignInResponse = {
    token: await startUserSession(c.env, user.id),
    account: await withPersona(c.env.DATABASE_URL, user),
  };
  return c.json(body);
});

auth.get("/me", requireUser, async (c) =>
  c.json(await withPersona(c.env.DATABASE_URL, c.var.user)),
);

// The person's own choices, such as being named on their gifts in the feed.
auth.put("/me", requireUser, async (c) => {
  const parsed = AccountChoicesSchema.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
  const { showInFeed, handle, intent } = parsed.data;
  const db = getDb(c.env.DATABASE_URL);
  const change: Partial<typeof users.$inferInsert> = {};
  if (showInFeed !== undefined) change.showInFeed = showInFeed;
  if (intent !== undefined) change.intent = intent;
  if (handle !== undefined) {
    const { wall } = await readAppSettings(c.env.DATABASE_URL);
    if (!wall.handlesEnabled) return c.json({ error: "handles_off" }, 403);
    const key = handle ? handleKey(handle) : null;
    if (key && HANDLES_KEPT.includes(key)) {
      return c.json({ error: "handle_taken" }, 409);
    }
    if (key) {
      const [other] = await db
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.handleKey, key), ne(users.id, c.var.user.id)))
        .limit(1);
      if (other) return c.json({ error: "handle_taken" }, 409);
    }
    change.handle = handle;
    change.handleKey = key;
  }
  try {
    await db.update(users).set(change).where(eq(users.id, c.var.user.id));
  } catch {
    // Two people asked for the same name at once; the database let one in.
    return c.json({ error: "handle_taken" }, 409);
  }
  return c.json(await withPersona(c.env.DATABASE_URL, c.var.user));
});

// The person's picture: a photo, or a short video that loops silently. The
// first bytes are checked, never the type the phone claims.
auth.put("/me/avatar", requireUser, async (c) => {
  const bucket = c.env.MEDIA;
  const { wall } = await readAppSettings(c.env.DATABASE_URL);
  if (!bucket || !wall.avatarsEnabled) {
    return c.json({ error: "media_off" }, 503);
  }
  const type = (c.req.header("content-type") ?? "")
    .split(";")[0]
    ?.trim()
    .toLowerCase() as WallMediaType;
  const kind = WALL_MEDIA_TYPES[type];
  if (!kind) return c.json({ error: "media_type_not_allowed" }, 415);
  const maxBytes =
    (kind === "photo" ? wall.maxPhotoMb : wall.avatarMaxVideoMb) * 1024 * 1024;
  const tooBig = () => c.json({ error: "media_too_big", maxBytes, kind }, 413);
  if (Number(c.req.header("content-length") ?? 0) > maxBytes) return tooBig();
  const bytes = new Uint8Array(await c.req.arrayBuffer());
  if (bytes.byteLength > maxBytes) return tooBig();
  if (bytes.byteLength < 16 || !looksLike(type, bytes)) {
    return c.json({ error: "media_type_not_allowed" }, 415);
  }
  const db = getDb(c.env.DATABASE_URL);
  const [before] = await db
    .select({ key: users.avatarKey })
    .from(users)
    .where(eq(users.id, c.var.user.id));
  const key = crypto.randomUUID();
  await bucket.put(key, bytes, { httpMetadata: { contentType: type } });
  await db
    .update(users)
    .set({ avatarKey: key, avatarType: type })
    .where(eq(users.id, c.var.user.id));
  await forgetFile(bucket, before?.key ?? null);
  return c.json(await withPersona(c.env.DATABASE_URL, c.var.user));
});

auth.delete("/me/avatar", requireUser, async (c) => {
  const db = getDb(c.env.DATABASE_URL);
  const [before] = await db
    .select({ key: users.avatarKey })
    .from(users)
    .where(eq(users.id, c.var.user.id));
  await db
    .update(users)
    .set({ avatarKey: null, avatarType: null })
    .where(eq(users.id, c.var.user.id));
  await forgetFile(c.env.MEDIA, before?.key ?? null);
  return c.json(await withPersona(c.env.DATABASE_URL, c.var.user));
});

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
  const [gone] = await getDb(c.env.DATABASE_URL)
    .delete(users)
    .where(eq(users.id, c.var.user.id))
    .returning({ avatarKey: users.avatarKey });
  await forgetFile(c.env.MEDIA, gone?.avatarKey ?? null);
  logger.info("account_deleted");
  return c.json({ ok: true });
});
