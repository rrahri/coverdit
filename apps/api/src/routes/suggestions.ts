import {
  InviteEmailRequestSchema,
  SuggestBusinessRequestSchema,
  type SuggestBusinessResponse,
  inviteLink,
} from "@coverdit/shared";
import { and, eq, gt, isNotNull, sql } from "drizzle-orm";
import { Hono } from "hono";
import { getDb } from "../db/client";
import {
  businessSuggestions,
  outreachOptOuts,
  outreachSends,
} from "../db/schema";
import { emailProvider, sendEmail } from "../lib/email";
import { businessReferral } from "../lib/emails/businessReferral";
import { randomToken, sha256Hex } from "../lib/passwords";
import { type UserEnv, requireUser } from "../lib/userAuth";
import { readAppSettings } from "./appConfig";
import { readSiteSettings } from "./siteSettings";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DAY = 24 * 60 * 60 * 1000;

// A signed-in person tells us about a business that should be on Coverdit,
// and gets a link to show or send it: the sign-up, marked with this
// suggestion so we know who brought the business in. An admin sees it on the
// Prospects tab with the person's name. The business is never told who.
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
        gt(businessSuggestions.createdAt, new Date(Date.now() - DAY)),
      ),
    );
  if ((recent?.count ?? 0) >= business.suggestionsPerDay) {
    return c.json({ error: "too_many" }, 429);
  }
  const [made] = await db
    .insert(businessSuggestions)
    .values({ ...parsed.data, userId: c.var.user.id })
    .returning({ id: businessSuggestions.id });
  if (!made) return c.json({ error: "invalid_request" }, 400);
  const body: SuggestBusinessResponse = {
    ok: true,
    id: made.id,
    link: inviteLink(made.id),
    canEmail: business.inviteEmailEnabled && emailProvider(c.env) !== null,
  };
  return c.json(body, 201);
});

// Sends the sign-up link, once, to an address someone at the business gave.
// A stranger types the address, so it is held tightly: one such email for a
// suggestion, a few a day for a person, never to an address that opted out,
// and never to one Coverdit has written to before. Like every email nobody
// asked for in writing, it carries our postal address and a link that stops
// any more, and none goes out while there is no postal address to print.
suggestionRoutes.post("/:id/email", requireUser, async (c) => {
  const id = c.req.param("id");
  if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
  const [{ business, outreach }, site] = await Promise.all([
    readAppSettings(c.env.DATABASE_URL),
    readSiteSettings(c.env.DATABASE_URL),
  ]);
  if (
    !business.suggestionsEnabled ||
    !business.inviteEmailEnabled ||
    !outreach.postalAddress ||
    emailProvider(c.env) === null
  ) {
    return c.json({ error: "email_off" }, 503);
  }
  const parsed = InviteEmailRequestSchema.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success) return c.json({ error: "invalid_email" }, 400);
  const email = parsed.data.email.toLowerCase();
  const db = getDb(c.env.DATABASE_URL);
  const [mine] = await db
    .select({
      id: businessSuggestions.id,
      businessName: businessSuggestions.businessName,
      inviteSentAt: businessSuggestions.inviteSentAt,
    })
    .from(businessSuggestions)
    .where(
      and(
        eq(businessSuggestions.id, id),
        eq(businessSuggestions.userId, c.var.user.id),
      ),
    )
    .limit(1);
  if (!mine) return c.json({ error: "not_found" }, 404);
  if (mine.inviteSentAt) return c.json({ error: "already_sent" }, 409);
  const [today] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(businessSuggestions)
    .where(
      and(
        eq(businessSuggestions.userId, c.var.user.id),
        isNotNull(businessSuggestions.inviteSentAt),
        gt(businessSuggestions.inviteSentAt, new Date(Date.now() - DAY)),
      ),
    );
  if ((today?.count ?? 0) >= business.inviteEmailsPerDay) {
    return c.json({ error: "too_many" }, 429);
  }
  const [[optedOut], [before]] = await Promise.all([
    db
      .select({ email: outreachOptOuts.email })
      .from(outreachOptOuts)
      .where(eq(outreachOptOuts.email, email))
      .limit(1),
    db
      .select({ id: outreachSends.id })
      .from(outreachSends)
      .where(eq(outreachSends.email, email))
      .limit(1),
  ]);
  // One answer for both, so nobody learns which addresses asked us to stop.
  if (optedOut || before) return c.json({ error: "cannot_email" }, 409);

  // Claimed before sending, so two taps at once cannot send two.
  const [claimed] = await db
    .update(businessSuggestions)
    .set({ inviteEmail: email, inviteSentAt: new Date() })
    .where(
      and(
        eq(businessSuggestions.id, id),
        sql`${businessSuggestions.inviteSentAt} is null`,
      ),
    )
    .returning({ id: businessSuggestions.id });
  if (!claimed) return c.json({ error: "already_sent" }, 409);
  const token = randomToken();
  const sent = await sendEmail(
    c.env,
    businessReferral({
      to: email,
      organizationName: mine.businessName,
      link: inviteLink(id),
      headline: business.inviteHeadline,
      mission: outreach.mission,
      postalAddress: outreach.postalAddress,
      unsubscribeUrl: `https://coverdit.org/unsubscribe?t=${token}`,
      contactEmail: site.contactEmail,
    }),
  );
  if (!sent) {
    // Nothing went out, so the person may try again.
    await db
      .update(businessSuggestions)
      .set({ inviteEmail: null, inviteSentAt: null })
      .where(eq(businessSuggestions.id, id));
    return c.json({ error: "failed" }, 502);
  }
  // Counted with every other invitation to this address, and what makes the
  // unsubscribe link work.
  await db.insert(outreachSends).values({
    email,
    flavor: "referred",
    tokenHash: await sha256Hex(token),
  });
  return c.json({ ok: true });
});
