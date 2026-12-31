import {
  type BusinessRole,
  INVITE_CODE_LENGTH,
  type RedeemInviteRequest,
  type WallInvite,
} from "@coverdit/shared";
import { and, asc, eq, gt, isNull, lt } from "drizzle-orm";
import { getDb } from "../db/client";
import {
  signups,
  userIdentities,
  userPasswords,
  userSessions,
  users,
  wallInvites,
  wallManagers,
} from "../db/schema";
import type { Env } from "../env";
import { readAppSettings } from "../routes/appConfig";
import { readSiteSettings } from "../routes/siteSettings";
import { emailProvider, sendEmail } from "./email";
import { businessInvite } from "./emails/businessInvite";
import { logger } from "./logger";
import { hashPassword, sha256Hex } from "./passwords";
import { roleFrom } from "./persona";

const MAX_WRONG_CODES = 5;
// Letters and digits that are hard to mix up when read out over the phone.
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const inviteHash = (email: string, code: string) =>
  sha256Hex(`invite:${email}:${code}`);
// People type codes with dashes, spaces and small letters.
const tidy = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, "");

const live = () =>
  and(isNull(wallInvites.usedAt), gt(wallInvites.expiresAt, new Date()));

// The invitations to a wall that can still be used.
export async function invitesOf(
  databaseUrl: string,
  signupId: string,
): Promise<WallInvite[]> {
  const rows = await getDb(databaseUrl)
    .select({
      id: wallInvites.id,
      email: wallInvites.email,
      role: wallInvites.role,
      expiresAt: wallInvites.expiresAt,
    })
    .from(wallInvites)
    .where(and(eq(wallInvites.signupId, signupId), live()))
    .orderBy(asc(wallInvites.email));
  return rows.map((row) => ({
    ...row,
    role: roleFrom(row.role),
    expiresAt: row.expiresAt.toISOString(),
  }));
}

// Invites an email address to manage a wall, replacing any earlier invitation of
// the same address to it. The code is returned so the caller can show it once when
// it is not emailed; it is never stored or logged.
export async function createInvite(
  env: Env,
  invite: {
    signupId: string;
    email: string;
    send: boolean;
    approved: boolean;
    // What the person will be at the business. An admin unless said otherwise.
    role?: BusinessRole;
  },
): Promise<{ code: string; emailed: boolean; days: number }> {
  const db = getDb(env.DATABASE_URL);
  const [{ business }, site] = await Promise.all([
    readAppSettings(env.DATABASE_URL),
    readSiteSettings(env.DATABASE_URL),
  ]);
  const code = Array.from(
    crypto.getRandomValues(new Uint8Array(INVITE_CODE_LENGTH)),
    (byte) => ALPHABET[byte % ALPHABET.length],
  ).join("");
  const fresh = {
    role: invite.role ?? "admin",
    codeHash: await inviteHash(invite.email, code),
    failedAttempts: 0,
    expiresAt: new Date(Date.now() + business.inviteDays * 86_400_000),
    usedAt: null,
  };
  await db
    .insert(wallInvites)
    .values({ signupId: invite.signupId, email: invite.email, ...fresh })
    .onConflictDoUpdate({
      target: [wallInvites.signupId, wallInvites.email],
      set: fresh,
    });
  // Old ones are of no use to anyone.
  await db
    .delete(wallInvites)
    .where(lt(wallInvites.expiresAt, new Date(Date.now() - 30 * 86_400_000)));

  let emailed = false;
  if (invite.send && emailProvider(env)) {
    const [place] = await db
      .select({ name: signups.organizationName })
      .from(signups)
      .where(eq(signups.id, invite.signupId))
      .limit(1);
    emailed = await sendEmail(
      env,
      businessInvite({
        to: invite.email,
        organizationName: place?.name ?? "",
        code,
        days: business.inviteDays,
        approved: invite.approved,
        contactEmail: site.contactEmail,
      }),
    );
  }
  return { code, emailed, days: business.inviteDays };
}

type Redeemed =
  | { ok: true; account: { id: string; email: string; name: string | null } }
  // The email already signs in with Apple or Google. The wall is linked to that
  // account, and the person signs in the way they always have.
  | {
      ok: false;
      reason: "sign_in_as_usual" | "invalid_invite" | "account_hidden";
    };

// Uses an invitation: makes the person's account (or, for an account that only
// ever had a password, replaces that password) and lets it manage the wall. A right
// code shows the person controls the address or was handed the code by an admin,
// which an account made by typing an email and a password never showed.
export async function redeemInvite(
  env: Env,
  request: RedeemInviteRequest,
): Promise<Redeemed> {
  const db = getDb(env.DATABASE_URL);
  const { hash, salt } = await hashPassword(request.password);
  const open = await db
    .select()
    .from(wallInvites)
    .where(
      and(
        eq(wallInvites.email, request.email),
        live(),
        lt(wallInvites.failedAttempts, MAX_WRONG_CODES),
      ),
    );
  const wanted = await inviteHash(request.email, tidy(request.code));
  const invite = open.find((row) => row.codeHash === wanted);
  if (!invite) {
    // A wrong guess counts against every invitation it could have been for.
    for (const row of open) {
      await db
        .update(wallInvites)
        .set({ failedAttempts: row.failedAttempts + 1 })
        .where(eq(wallInvites.id, row.id));
    }
    if (open.length > 0) logger.warn("invite_code_wrong");
    return { ok: false, reason: "invalid_invite" };
  }

  const columns = { id: users.id, email: users.email, name: users.name };
  let [account] = await db
    .select({ ...columns, hiddenAt: users.hiddenAt })
    .from(users)
    .where(eq(users.email, request.email))
    .limit(1);
  if (account?.hiddenAt) return { ok: false, reason: "account_hidden" };
  let usual = false;
  if (!account) {
    const [made] = await db
      .insert(users)
      .values({ email: request.email })
      .returning(columns);
    if (!made) return { ok: false, reason: "invalid_invite" };
    account = { ...made, hiddenAt: null };
    await db
      .insert(userPasswords)
      .values({ userId: made.id, passwordHash: hash, passwordSalt: salt });
  } else {
    const [identity] = await db
      .select({ userId: userIdentities.userId })
      .from(userIdentities)
      .where(eq(userIdentities.userId, account.id))
      .limit(1);
    if (identity) {
      usual = true;
    } else {
      // Whoever made this account by typing the address loses it to the person
      // who has now shown the address is theirs.
      await db.delete(userSessions).where(eq(userSessions.userId, account.id));
      const fresh = {
        passwordHash: hash,
        passwordSalt: salt,
        failedAttempts: 0,
        lockedUntil: null,
      };
      await db
        .insert(userPasswords)
        .values({ userId: account.id, ...fresh })
        .onConflictDoUpdate({ target: userPasswords.userId, set: fresh });
      logger.info("password_replaced_by_invite");
    }
  }
  await db
    .insert(wallManagers)
    .values({
      signupId: invite.signupId,
      userId: account.id,
      role: roleFrom(invite.role),
    })
    .onConflictDoNothing();
  await db
    .update(wallInvites)
    .set({ usedAt: new Date() })
    .where(eq(wallInvites.id, invite.id));
  logger.info("invite_used");
  if (usual) return { ok: false, reason: "sign_in_as_usual" };
  return {
    ok: true,
    account: { id: account.id, email: account.email, name: account.name },
  };
}
