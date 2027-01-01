import {
  type AdminSuggestion,
  type AppSettings,
  EmailLogoTypeSchema,
  type OutreachFunnel,
  type OutreachRefusal,
  type OutreachRow,
  OutreachSendInputSchema,
  type OutreachTarget,
  OutreachTargetSchema,
  ProspectInputSchema,
  ProspectLogoLinkSchema,
  SignupPrefillRequestSchema,
  UnsubscribeInputSchema,
  type WantedPlacesResponse,
} from "@coverdit/shared";
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  sql,
} from "drizzle-orm";
import { type Context, Hono } from "hono";
import { getDb } from "../db/client";
import {
  auditLog,
  businessSuggestions,
  outreachOptOuts,
  outreachSends,
  prospectInterest,
  prospects,
  signups,
  users,
} from "../db/schema";
import type { Env } from "../env";
import { type AdminEnv, recordAudit, requireAdmin } from "../lib/adminAuth";
import { sendEmail } from "../lib/email";
import { businessOutreach } from "../lib/emails/businessOutreach";
import { logger } from "../lib/logger";
import { logoHeaders } from "../lib/logo";
import { randomToken, sha256Hex } from "../lib/passwords";
import { fetchPublic, prefillFromWebsite, safeUrl } from "../lib/prefill";
import { type UserEnv, currentUser, requireUser } from "../lib/userAuth";
import { readAppSettings } from "./appConfig";
import { forgetFile, looksLike } from "./business";
import { readSiteSettings } from "./siteSettings";

// Inviting businesses on to Coverdit. An admin keeps a list of prospects and
// sends each an invitation; a business that signed up and is not approved yet is
// in the same list and gets a different one. Three things hold whoever asks: an
// address that opted out is never emailed, no address is emailed more often or
// more times than the settings allow, and nothing goes out without a postal
// address to print on it.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DAY_MS = 86_400_000;

type Target = {
  kind: "prospect" | "signup";
  id: string;
  // The person who suggested this business in the app, when one did.
  referrer: string | null;
  organizationName: string;
  email: string;
  website: string;
  items: string;
  phone: string;
  contactName: string;
  stage: OutreachRow["stage"];
  // Neighbors who asked for it in the app. Always 0 for a sign-up.
  interested: number;
  // The file of a logo an admin uploaded. Only a prospect has one.
  logoKey: string | null;
};
type History = { sent: number; last: Date | null; optedOut: boolean };

const referrerText = (who: { name: string | null; email: string | null }) =>
  who.email ? (who.name ? `${who.name}, ${who.email}` : who.email) : null;

// Every business that could be invited: the prospects, then the sign-ups still
// waiting whose address is not already a prospect's.
async function targets(env: Env): Promise<Target[]> {
  const db = getDb(env.DATABASE_URL);
  const [listed, referred, asked, businesses] = await Promise.all([
    db.select().from(prospects).orderBy(desc(prospects.createdAt)),
    db
      .select({
        prospectId: businessSuggestions.prospectId,
        name: users.name,
        email: users.email,
      })
      .from(businessSuggestions)
      .leftJoin(users, eq(users.id, businessSuggestions.userId))
      .where(isNotNull(businessSuggestions.prospectId))
      .orderBy(asc(businessSuggestions.createdAt)),
    db
      .select({
        id: prospectInterest.prospectId,
        count: sql<number>`count(*)::int`,
      })
      .from(prospectInterest)
      .groupBy(prospectInterest.prospectId),
    db
      .select({
        id: signups.id,
        name: signups.organizationName,
        email: signups.email,
        website: signups.website,
        phone: signups.phone,
        contactName: signups.name,
        approvedAt: signups.approvedAt,
        hiddenAt: signups.hiddenAt,
        isTest: signups.isTest,
      })
      .from(signups)
      .where(eq(signups.kind, "organization"))
      .orderBy(desc(signups.createdAt)),
  ]);
  const byEmail = new Map(
    businesses.map((row) => [row.email.toLowerCase(), row]),
  );
  const mine = new Set(listed.map((row) => row.email));
  const interest = new Map(asked.map((row) => [row.id, row.count]));
  // The first person to suggest it is the referrer.
  const referrers = new Map<string, string>();
  for (const row of referred) {
    const who = referrerText(row);
    if (row.prospectId && who && !referrers.has(row.prospectId)) {
      referrers.set(row.prospectId, who);
    }
  }
  return [
    ...listed.map((row): Target => {
      const signedUp = byEmail.get(row.email);
      return {
        kind: "prospect",
        id: row.id,
        referrer: referrers.get(row.id) ?? null,
        organizationName: row.organizationName,
        email: row.email,
        website: row.website,
        items: row.items,
        phone: row.phone,
        contactName: row.contactName,
        interested: interest.get(row.id) ?? 0,
        logoKey: row.logoType ? row.logoKey : null,
        stage: !signedUp
          ? "not_started"
          : signedUp.approvedAt
            ? "approved"
            : "applied",
      };
    }),
    ...businesses
      .filter(
        (row) =>
          !row.approvedAt &&
          !row.hiddenAt &&
          !row.isTest &&
          !mine.has(row.email.toLowerCase()),
      )
      .map(
        (row): Target => ({
          kind: "signup",
          id: row.id,
          referrer: null,
          organizationName: row.name ?? "",
          email: row.email.toLowerCase(),
          website: row.website ?? "",
          items: "",
          phone: row.phone ?? "",
          contactName: row.contactName ?? "",
          interested: 0,
          logoKey: null,
          stage: "applied",
        }),
      ),
  ];
}

async function histories(
  env: Env,
  emails: string[],
): Promise<Map<string, History>> {
  const found = new Map<string, History>();
  if (emails.length === 0) return found;
  const db = getDb(env.DATABASE_URL);
  const [sends, optOuts] = await Promise.all([
    db
      .select({
        email: outreachSends.email,
        sent: sql<number>`count(*)::int`,
        last: sql<string>`max(${outreachSends.sentAt})`,
      })
      .from(outreachSends)
      .where(inArray(outreachSends.email, emails))
      .groupBy(outreachSends.email),
    db
      .select({ email: outreachOptOuts.email })
      .from(outreachOptOuts)
      .where(inArray(outreachOptOuts.email, emails)),
  ]);
  for (const email of emails) {
    found.set(email, { sent: 0, last: null, optedOut: false });
  }
  for (const row of sends) {
    const history = found.get(row.email);
    if (history) {
      history.sent = row.sent;
      history.last = new Date(row.last);
    }
  }
  for (const row of optOuts) {
    const history = found.get(row.email);
    if (history) history.optedOut = true;
  }
  return found;
}

// Why this one may not be emailed now, or null when it may.
function blocked(
  target: Target,
  history: History,
  outreach: AppSettings["outreach"],
  now: number,
): OutreachRefusal | null {
  if (target.stage === "approved") return "approved";
  if (history.optedOut) return "opted_out";
  if (history.sent >= outreach.maxEmails) return "limit";
  if (
    history.last &&
    now - history.last.getTime() < outreach.minDaysBetween * DAY_MS
  ) {
    return "too_soon";
  }
  // The first invitation can be held until enough neighbors have asked.
  if (
    target.kind === "prospect" &&
    target.stage === "not_started" &&
    history.sent === 0 &&
    target.interested < outreach.minInterested
  ) {
    return "waiting";
  }
  return null;
}

// The email for one business. The unsubscribe link here is a stand-in when the
// admin is only looking; a real one is made at the moment of sending.
// `sentBefore` is how many this address has already had.
function emailFor(
  { outreach, site }: Mailing,
  target: Target,
  sentBefore: number,
  unsubscribeUrl: string,
) {
  return businessOutreach({
    to: target.email,
    flavor: target.stage === "applied" ? "applied" : "not_started",
    organizationName: target.organizationName,
    contactName: target.contactName,
    items: target.items,
    givers: target.interested,
    sentBefore,
    maxEmails: outreach.maxEmails,
    opening: outreach.opening,
    // An email program fetches the picture itself, so it needs the full address.
    logoUrl: target.logoKey
      ? `https://coverdit.org${logoPath(target.logoKey)}`
      : null,
    mission: outreach.mission,
    postalAddress: outreach.postalAddress,
    unsubscribeUrl,
    contactEmail: site.contactEmail,
  });
}

// The settings every invitation in one batch is written from.
type Mailing = {
  outreach: AppSettings["outreach"];
  site: Awaited<ReturnType<typeof readSiteSettings>>;
};
async function mailing(env: Env): Promise<Mailing> {
  const [{ outreach }, site] = await Promise.all([
    readAppSettings(env.DATABASE_URL),
    readSiteSettings(env.DATABASE_URL),
  ]);
  return { outreach, site };
}

// Sends one invitation, if the rules allow it at this moment, and records it.
// The history is read again here, so two sends at once cannot double up.
// `by` is the admin who asked, or "automatic" for a follow-up sent on its own.
async function sendOne(
  env: Env,
  settings: Mailing,
  target: Target,
  by: string,
): Promise<OutreachRefusal | null> {
  const history = (await histories(env, [target.email])).get(target.email);
  const refusal = history
    ? blocked(target, history, settings.outreach, Date.now())
    : null;
  if (refusal) return refusal;
  const token = randomToken();
  const email = emailFor(
    settings,
    target,
    history?.sent ?? 0,
    `https://coverdit.org/unsubscribe?t=${token}`,
  );
  if (!(await sendEmail(env, email))) return "failed";
  const db = getDb(env.DATABASE_URL);
  await db.insert(outreachSends).values({
    email: target.email,
    flavor: target.stage === "applied" ? "applied" : "not_started",
    tokenHash: await sha256Hex(token),
  });
  await db.insert(auditLog).values({
    adminEmail: by,
    action: by === AUTOMATIC ? "outreach_followup_sent" : "outreach_sent",
    target: target.id,
    detail: target.organizationName,
  });
  return null;
}

// Who the activity log names for an email nobody pressed a button for.
const AUTOMATIC = "automatic";

// The daily follow-ups: writes again to businesses an admin has already
// invited, where the gap has passed and the limit is not reached. It never
// writes a first email, never throws, and stops at the day's limit.
export async function runFollowUps(env: Env): Promise<number> {
  try {
    const settings = await mailing(env);
    const { outreach } = settings;
    if (!outreach.enabled || !outreach.followUps || !outreach.postalAddress) {
      return 0;
    }
    const all = await targets(env);
    const past = await histories(
      env,
      all.map((row) => row.email),
    );
    const now = Date.now();
    const due = all
      .filter((row) => {
        const history = past.get(row.email);
        return (
          history &&
          history.sent > 0 &&
          blocked(row, history, outreach, now) === null
        );
      })
      // Whoever has waited longest goes first.
      .sort(
        (a, b) =>
          (past.get(a.email)?.last?.getTime() ?? 0) -
          (past.get(b.email)?.last?.getTime() ?? 0),
      )
      .slice(0, outreach.followUpsPerDay);
    let sent = 0;
    for (const target of due) {
      if ((await sendOne(env, settings, target, AUTOMATIC)) === null) sent++;
    }
    logger.info("outreach_followups", { due: due.length, sent });
    return sent;
  } catch (error) {
    logger.error("outreach_followups_failed", {
      message: error instanceof Error ? error.message : "unknown",
    });
    return 0;
  }
}

// Where a prospect's logo is served. The end is the file's own random name, so
// it changes with the logo and says nothing about the prospect.
const logoPath = (key: string) => `/outreach/logo/${key}`;

const find = (all: Target[], wanted: OutreachTarget) =>
  all.find((row) => row.kind === wanted.kind && row.id === wanted.id);

export const outreachAdmin = new Hono<AdminEnv>();

outreachAdmin.get("/prospects", requireAdmin, async (c) => {
  const [all, { outreach }] = await Promise.all([
    targets(c.env),
    readAppSettings(c.env.DATABASE_URL),
  ]);
  const past = await histories(
    c.env,
    all.map((row) => row.email),
  );
  const now = Date.now();
  const rows: OutreachRow[] = all.map((row) => {
    const history = past.get(row.email) ?? {
      sent: 0,
      last: null,
      optedOut: false,
    };
    const { logoKey, ...rest } = row;
    return {
      ...rest,
      logoUrl: logoKey ? logoPath(logoKey) : null,
      emailsSent: history.sent,
      lastSentAt: history.last?.toISOString() ?? null,
      optedOut: history.optedOut,
      blocked: blocked(row, history, outreach, now),
    };
  });
  const count = (test: (row: OutreachRow) => boolean) =>
    rows.filter(test).length;
  const signedUp = (row: OutreachRow) => row.stage !== "not_started";
  const funnel: OutreachFunnel = {
    listed: rows.length,
    emailed: count((row) => row.emailsSent > 0),
    applied: count((row) => row.stage === "applied"),
    approved: count((row) => row.stage === "approved"),
    converted: count((row) => row.emailsSent > 0 && signedUp(row)),
    optedOut: count((row) => row.optedOut),
    interested: rows.reduce((sum, row) => sum + row.interested, 0),
    followUpDue: count((row) => row.emailsSent > 0 && row.blocked === null),
  };
  return c.json({
    rows,
    funnel,
    followUps: outreach.followUps,
    // What stops every send, so the page can say so before anyone tries.
    ready: outreach.enabled && outreach.postalAddress !== "",
    enabled: outreach.enabled,
    hasAddress: outreach.postalAddress !== "",
  });
});

outreachAdmin.post("/prospects", requireAdmin, async (c) => {
  const parsed = ProspectInputSchema.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
  const { suggestionId, ...values } = parsed.data;
  const db = getDb(c.env.DATABASE_URL);
  const [made] = await db
    .insert(prospects)
    .values(values)
    .onConflictDoNothing()
    .returning({ id: prospects.id });
  if (!made) return c.json({ error: "email_in_use" }, 409);
  // Made from a person's suggestion: that person stays as the referrer, and
  // the suggestion leaves the list of ones waiting.
  if (suggestionId) {
    await db
      .update(businessSuggestions)
      .set({ prospectId: made.id })
      .where(
        and(
          eq(businessSuggestions.id, suggestionId),
          isNull(businessSuggestions.prospectId),
        ),
      );
  }
  await recordAudit(
    c,
    c.var.admin.email,
    "prospect_added",
    made.id,
    parsed.data.organizationName,
  );
  return c.json({ id: made.id }, 201);
});

// Businesses that people suggested in the app and no admin has dealt with yet.
outreachAdmin.get("/suggestions", requireAdmin, async (c) => {
  const rows = await getDb(c.env.DATABASE_URL)
    .select({
      id: businessSuggestions.id,
      businessName: businessSuggestions.businessName,
      website: businessSuggestions.website,
      contact: businessSuggestions.contact,
      note: businessSuggestions.note,
      address: businessSuggestions.address,
      inviteEmail: businessSuggestions.inviteEmail,
      signupId: businessSuggestions.signupId,
      createdAt: businessSuggestions.createdAt,
      referrerName: users.name,
      referrerEmail: users.email,
    })
    .from(businessSuggestions)
    .leftJoin(users, eq(users.id, businessSuggestions.userId))
    .where(isNull(businessSuggestions.prospectId))
    .orderBy(desc(businessSuggestions.createdAt))
    .limit(200);
  const body: { suggestions: AdminSuggestion[] } = {
    suggestions: rows.map(({ signupId, ...row }) => ({
      ...row,
      signedUp: signupId !== null,
      createdAt: row.createdAt.toISOString(),
    })),
  };
  return c.json(body);
});

// Drops a suggestion an admin will not follow up.
outreachAdmin.delete("/suggestions/:id", requireAdmin, async (c) => {
  const id = c.req.param("id");
  if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
  const [gone] = await getDb(c.env.DATABASE_URL)
    .delete(businessSuggestions)
    .where(
      and(
        eq(businessSuggestions.id, id),
        isNull(businessSuggestions.prospectId),
      ),
    )
    .returning({ name: businessSuggestions.businessName });
  if (!gone) return c.json({ error: "not_found" }, 404);
  await recordAudit(
    c,
    c.var.admin.email,
    "suggestion_dismissed",
    id,
    gone.name,
  );
  return c.json({ ok: true });
});

outreachAdmin.put("/prospects/:id", requireAdmin, async (c) => {
  const id = c.req.param("id");
  if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
  const parsed = ProspectInputSchema.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
  const db = getDb(c.env.DATABASE_URL);
  const [taken] = await db
    .select({ id: prospects.id })
    .from(prospects)
    .where(eq(prospects.email, parsed.data.email))
    .limit(1);
  if (taken && taken.id !== id) return c.json({ error: "email_in_use" }, 409);
  const { suggestionId: _, ...values } = parsed.data;
  const [saved] = await db
    .update(prospects)
    .set(values)
    .where(eq(prospects.id, id))
    .returning({ id: prospects.id });
  if (!saved) return c.json({ error: "not_found" }, 404);
  await recordAudit(
    c,
    c.var.admin.email,
    "prospect_changed",
    id,
    parsed.data.organizationName,
  );
  return c.json({ ok: true });
});

// Removes a prospect from the list. What was sent to its address, and any
// request to stop, are kept.
outreachAdmin.delete("/prospects/:id", requireAdmin, async (c) => {
  const id = c.req.param("id");
  if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
  const [gone] = await getDb(c.env.DATABASE_URL)
    .delete(prospects)
    .where(eq(prospects.id, id))
    .returning({
      name: prospects.organizationName,
      logoKey: prospects.logoKey,
    });
  if (!gone) return c.json({ error: "not_found" }, 404);
  await forgetFile(c.env.MEDIA, gone.logoKey);
  await recordAudit(c, c.var.admin.email, "prospect_removed", id, gone.name);
  return c.json({ ok: true });
});

// Keeps a picture as a prospect's logo, in place of any it had. The first bytes
// decide what it is, never what the sender or another website said.
async function keepLogo(
  c: Context<AdminEnv>,
  id: string,
  bytes: Uint8Array,
  claimed: string | null,
) {
  const bucket = c.env.MEDIA;
  if (!bucket) return c.json({ error: "media_off" }, 503);
  const type = EmailLogoTypeSchema.options.find(
    (kind) => bytes.byteLength >= 16 && looksLike(kind, bytes),
  );
  if (!type || (claimed !== null && claimed !== type)) {
    return c.json({ error: "media_type_not_allowed" }, 415);
  }
  const db = getDb(c.env.DATABASE_URL);
  const [before] = await db
    .select({ key: prospects.logoKey, name: prospects.organizationName })
    .from(prospects)
    .where(eq(prospects.id, id))
    .limit(1);
  if (!before) return c.json({ error: "not_found" }, 404);
  const key = crypto.randomUUID();
  await bucket.put(key, bytes, { httpMetadata: { contentType: type } });
  await db
    .update(prospects)
    .set({ logoKey: key, logoType: type })
    .where(eq(prospects.id, id));
  await forgetFile(bucket, before.key);
  await recordAudit(c, c.var.admin.email, "prospect_logo_set", id, before.name);
  return c.json({ logoUrl: logoPath(key) });
}

const maxLogoBytes = async (env: Env) =>
  (await readAppSettings(env.DATABASE_URL)).business.maxLogoMb * 1024 * 1024;

// Adds or replaces a prospect's logo. The picture is the request body and its
// kind is the Content-Type header.
outreachAdmin.put("/prospects/:id/logo", requireAdmin, async (c) => {
  const id = c.req.param("id");
  if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
  const claimed = (c.req.header("content-type") ?? "")
    .split(";")[0]
    ?.trim()
    .toLowerCase();
  if (!EmailLogoTypeSchema.safeParse(claimed).success) {
    return c.json({ error: "media_type_not_allowed" }, 415);
  }
  const maxBytes = await maxLogoBytes(c.env);
  const tooBig = () => c.json({ error: "media_too_big", maxBytes }, 413);
  if (Number(c.req.header("content-length") ?? 0) > maxBytes) return tooBig();
  const bytes = new Uint8Array(await c.req.arrayBuffer());
  if (bytes.byteLength > maxBytes) return tooBig();
  return keepLogo(c, id, bytes, claimed ?? null);
});

// The same, from a link: the server fetches the picture once and keeps its own
// copy, so the email does not depend on another website. Only a public address
// is fetched, and what comes back is a stranger's file until its bytes say PNG
// or JPEG.
outreachAdmin.post("/prospects/:id/logo-link", requireAdmin, async (c) => {
  const id = c.req.param("id");
  if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
  const parsed = ProspectLogoLinkSchema.safeParse(
    await c.req.json().catch(() => null),
  );
  const url = parsed.success ? safeUrl(parsed.data.url) : null;
  if (!url) return c.json({ error: "link_not_allowed" }, 400);
  const maxBytes = await maxLogoBytes(c.env);
  const file = await fetchPublic(url, "image/png, image/jpeg", maxBytes).catch(
    () => null,
  );
  if (!file) return c.json({ error: "link_not_read" }, 422);
  if (!file.whole) return c.json({ error: "media_too_big", maxBytes }, 413);
  return keepLogo(c, id, file.bytes, null);
});

outreachAdmin.delete("/prospects/:id/logo", requireAdmin, async (c) => {
  const id = c.req.param("id");
  if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
  const db = getDb(c.env.DATABASE_URL);
  const [before] = await db
    .select({ key: prospects.logoKey, name: prospects.organizationName })
    .from(prospects)
    .where(eq(prospects.id, id))
    .limit(1);
  if (!before) return c.json({ error: "not_found" }, 404);
  await db
    .update(prospects)
    .set({ logoKey: null, logoType: null })
    .where(eq(prospects.id, id));
  await forgetFile(c.env.MEDIA, before.key);
  await recordAudit(
    c,
    c.var.admin.email,
    "prospect_logo_removed",
    id,
    before.name,
  );
  return c.json({ ok: true });
});

// Reads a business's website to suggest its name and phone for the form. The
// page is untrusted text; only public addresses are fetched.
outreachAdmin.post("/prospects/suggest", requireAdmin, async (c) => {
  const parsed = SignupPrefillRequestSchema.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
  if (!c.env.OPENROUTER_API_KEY) return c.json({ error: "not_set_up" }, 503);
  const { business } = await readAppSettings(c.env.DATABASE_URL);
  const result = await prefillFromWebsite(
    c.env,
    parsed.data.url,
    business.prefillModel,
  );
  if (!result.ok) {
    return c.json(
      { error: result.reason },
      result.reason === "failed" ? 502 : 422,
    );
  }
  return c.json({
    organizationName: result.suggestion.organizationName ?? "",
    phone: result.suggestion.phone ?? "",
    description: result.suggestion.description ?? "",
  });
});

// Shows the admin the exact email one business would get. Nothing is sent.
outreachAdmin.post("/outreach/preview", requireAdmin, async (c) => {
  const parsed = OutreachTargetSchema.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
  const target = find(await targets(c.env), parsed.data);
  if (!target) return c.json({ error: "not_found" }, 404);
  // What it would get next: a reminder, if it has been written to before.
  const history = (await histories(c.env, [target.email])).get(target.email);
  const email = emailFor(
    await mailing(c.env),
    target,
    history?.sent ?? 0,
    "https://coverdit.org/unsubscribe",
  );
  return c.json({ subject: email.subject, html: email.html, text: email.text });
});

// Sends the invitation to each business named, and says what became of each.
outreachAdmin.post("/outreach/send", requireAdmin, async (c) => {
  const parsed = OutreachSendInputSchema.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
  const { outreach } = await readAppSettings(c.env.DATABASE_URL);
  if (!outreach.enabled) return c.json({ error: "outreach_off" }, 409);
  if (!outreach.postalAddress) return c.json({ error: "address_missing" }, 409);
  const all = await targets(c.env);
  const settings = await mailing(c.env);
  const results: {
    kind: string;
    id: string;
    sent: boolean;
    reason: OutreachRefusal | null;
  }[] = [];
  // One address is written to once however many times it was named.
  const done = new Set<string>();
  for (const wanted of parsed.data.targets) {
    const target = find(all, wanted);
    const say = (reason: OutreachRefusal | null) =>
      results.push({ ...wanted, sent: reason === null, reason });
    if (!target) {
      say("not_found");
      continue;
    }
    if (done.has(target.email)) continue;
    done.add(target.email);
    say(await sendOne(c.env, settings, target, c.var.admin.email));
  }
  return c.json({ results });
});

// Lets an admin put an address on the do-not-contact list by hand, for a
// business that asked some other way. There is no taking one off here.
outreachAdmin.post("/outreach/opt-out", requireAdmin, async (c) => {
  const parsed = OutreachTargetSchema.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
  const target = find(await targets(c.env), parsed.data);
  if (!target) return c.json({ error: "not_found" }, 404);
  await getDb(c.env.DATABASE_URL)
    .insert(outreachOptOuts)
    .values({ email: target.email })
    .onConflictDoNothing();
  await recordAudit(
    c,
    c.var.admin.email,
    "outreach_opted_out",
    target.id,
    target.organizationName,
  );
  return c.json({ ok: true });
});

// The link at the foot of an invitation. Whoever holds it stops any more email
// to the address it was sent to. The answer is the same whether or not the link
// was real, so it says nothing about who is on the list.
export async function unsubscribe(c: Context<{ Bindings: Env }>) {
  const parsed = UnsubscribeInputSchema.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
  const db = getDb(c.env.DATABASE_URL);
  const [send] = await db
    .select({ email: outreachSends.email })
    .from(outreachSends)
    .where(eq(outreachSends.tokenHash, await sha256Hex(parsed.data.token)))
    .limit(1);
  if (send) {
    await db
      .insert(outreachOptOuts)
      .values({ email: send.email })
      .onConflictDoNothing();
  }
  return c.json({ ok: true });
}

// What the app shows of the prospects: businesses not on Coverdit yet, where a
// neighbor can say they would cover something. Only the name and what might be
// covered leave the server, never the address or anything else an admin typed.
// One that has signed up, or asked us to stop, is not shown.
export const wantedRoutes = new Hono<UserEnv>();

wantedRoutes.get("/", async (c) => {
  const { outreach } = await readAppSettings(c.env.DATABASE_URL);
  const empty: WantedPlacesResponse = { places: [] };
  if (!outreach.enabled || !outreach.askNeighbors) return c.json(empty);
  const all = (await targets(c.env)).filter(
    (row) => row.kind === "prospect" && row.stage === "not_started",
  );
  if (all.length === 0) return c.json(empty);
  const db = getDb(c.env.DATABASE_URL);
  const user = await currentUser(c);
  const [stopped, asked] = await Promise.all([
    db
      .select({ email: outreachOptOuts.email })
      .from(outreachOptOuts)
      .where(
        inArray(
          outreachOptOuts.email,
          all.map((row) => row.email),
        ),
      ),
    user
      ? db
          .select({ id: prospectInterest.prospectId })
          .from(prospectInterest)
          .where(eq(prospectInterest.userId, user.id))
      : [],
  ]);
  const out = new Set(stopped.map((row) => row.email));
  const mine = new Set(asked.map((row) => row.id));
  const body: WantedPlacesResponse = {
    places: all
      .filter((row) => !out.has(row.email))
      .map((row) => ({
        id: row.id,
        name: row.organizationName,
        items: row.items,
        interested: row.interested,
        mine: mine.has(row.id),
      })),
  };
  return c.json(body);
});

// Says "I would cover something here", once for each person, or takes it back.
wantedRoutes.post("/:id", requireUser, async (c) => {
  const id = c.req.param("id");
  const { outreach } = await readAppSettings(c.env.DATABASE_URL);
  if (!UUID.test(id) || !outreach.enabled || !outreach.askNeighbors) {
    return c.json({ error: "not_found" }, 404);
  }
  const db = getDb(c.env.DATABASE_URL);
  const [prospect] = await db
    .select({ id: prospects.id })
    .from(prospects)
    .where(eq(prospects.id, id))
    .limit(1);
  if (!prospect) return c.json({ error: "not_found" }, 404);
  await db
    .insert(prospectInterest)
    .values({ prospectId: id, userId: c.var.user.id })
    .onConflictDoNothing();
  return c.json({ ok: true });
});

wantedRoutes.delete("/:id", requireUser, async (c) => {
  const id = c.req.param("id");
  if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
  await getDb(c.env.DATABASE_URL)
    .delete(prospectInterest)
    .where(
      and(
        eq(prospectInterest.prospectId, id),
        eq(prospectInterest.userId, c.var.user.id),
      ),
    );
  return c.json({ ok: true });
});

// A prospect's logo, for the email program that shows its invitation. Anyone
// may fetch it, as with any picture in an email, but only by the file's own
// random name, and only a file that is some prospect's logo: the same bucket
// holds pictures that are not public.
export async function prospectLogo(c: Context<{ Bindings: Env }>) {
  const key = c.req.param("key") ?? "";
  if (!UUID.test(key)) return c.json({ error: "not_found" }, 404);
  const [row] = await getDb(c.env.DATABASE_URL)
    .select({ type: prospects.logoType })
    .from(prospects)
    .where(eq(prospects.logoKey, key))
    .limit(1);
  const file = row?.type ? await c.env.MEDIA?.get(key) : null;
  if (!row?.type || !file) return c.json({ error: "not_found" }, 404);
  return c.body(
    await file.arrayBuffer(),
    200,
    logoHeaders(row.type, "public, max-age=31536000, immutable"),
  );
}
