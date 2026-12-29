import { and, eq, gt } from "drizzle-orm";
import type { Context, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { getDb } from "../db/client";
import { adminSessions, admins, auditLog } from "../db/schema";
import type { Env } from "../env";
import { randomToken, sha256Hex } from "./passwords";
import { bearerToken } from "./userAuth";

export type AdminEnv = {
  Bindings: Env;
  Variables: { admin: { id: string; email: string } };
};

// The __Host- prefix makes browsers refuse the cookie unless it is Secure, has no
// Domain and has Path=/, so another subdomain cannot set or read it.
const COOKIE = "__Host-coverdit_admin";
const SESSION_HOURS = 12;

export function allowedAdminEmails(env: Env): string[] {
  return (env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

// The mobile app says so in a header. Browsers always add Sec-Fetch-Site and pages
// cannot remove it, so a script in the portal cannot pretend to be the app to get hold
// of a token.
const isMobileApp = (c: Context<AdminEnv>) =>
  c.req.header("x-coverdit-client") === "app" &&
  !c.req.header("sec-fetch-site") &&
  !c.req.header("origin");

// The app sends its token in a header; a browser has the cookie.
const sessionToken = (c: Context<AdminEnv>) =>
  bearerToken(c) ?? getCookie(c, COOKIE);

// Starts a session. Browsers get it as a cookie scripts cannot read. The mobile app
// gets the token itself, returned here for the route to send.
export async function startSession(
  c: Context<AdminEnv>,
  adminId: string,
): Promise<{ token?: string }> {
  const token = randomToken();
  await getDb(c.env.DATABASE_URL)
    .insert(adminSessions)
    .values({
      adminId,
      tokenHash: await sha256Hex(token),
      expiresAt: new Date(Date.now() + SESSION_HOURS * 3_600_000),
    });
  if (isMobileApp(c)) return { token };
  setCookie(c, COOKIE, token, {
    httpOnly: true,
    secure: true,
    sameSite: "Strict",
    path: "/",
    maxAge: SESSION_HOURS * 3600,
  });
  return {};
}

export async function endSession(c: Context<AdminEnv>) {
  const token = sessionToken(c);
  if (token) {
    await getDb(c.env.DATABASE_URL)
      .delete(adminSessions)
      .where(eq(adminSessions.tokenHash, await sha256Hex(token)));
  }
  deleteCookie(c, COOKIE, { secure: true, path: "/" });
}

// Lets a request through only with a live session whose admin is still on the
// ADMIN_EMAILS list, so taking an email off the list locks that person out at once.
export const requireAdmin: MiddlewareHandler<AdminEnv> = async (c, next) => {
  const token = sessionToken(c);
  if (!token) return c.json({ error: "signed_out" }, 401);

  const [row] = await getDb(c.env.DATABASE_URL)
    .select({ id: admins.id, email: admins.email })
    .from(adminSessions)
    .innerJoin(admins, eq(admins.id, adminSessions.adminId))
    .where(
      and(
        eq(adminSessions.tokenHash, await sha256Hex(token)),
        gt(adminSessions.expiresAt, new Date()),
      ),
    )
    .limit(1);
  if (!row || !allowedAdminEmails(c.env).includes(row.email)) {
    return c.json({ error: "signed_out" }, 401);
  }
  c.set("admin", row);
  await next();
};

// Browsers say where a request came from. Anything that changes data must come
// from our own pages, which stops another website acting with an admin's cookie.
export const sameOriginOnly: MiddlewareHandler<AdminEnv> = async (c, next) => {
  if (c.req.method !== "GET" && c.req.method !== "HEAD") {
    const site = c.req.header("sec-fetch-site");
    const origin = c.req.header("origin");
    const crossSite = site
      ? site !== "same-origin"
      : Boolean(origin) && origin !== new URL(c.req.url).origin;
    if (crossSite) return c.json({ error: "cross_site" }, 403);
  }
  await next();
};

export async function recordAudit(
  c: Context<AdminEnv>,
  adminEmail: string,
  action: string,
  target?: string,
  detail?: string,
) {
  await getDb(c.env.DATABASE_URL)
    .insert(auditLog)
    .values({
      adminEmail,
      action,
      target: target ?? null,
      detail: detail ?? null,
    });
}
