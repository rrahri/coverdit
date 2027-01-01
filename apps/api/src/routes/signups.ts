import {
  LOGO_MAX_BYTES,
  type LogoUpload,
  SignupRequestSchema,
} from "@coverdit/shared";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { Context } from "hono";
import { getDb } from "../db/client";
import { businessSuggestions, signups, wallManagers } from "../db/schema";
import type { Env } from "../env";
import { emailProvider, sendEmail } from "../lib/email";
import { signupConfirmation } from "../lib/emails/signupConfirmation";
import { geocode } from "../lib/geocode";
import { createInvite } from "../lib/invites";
import { logger } from "../lib/logger";
import { currentUser } from "../lib/userAuth";
import { readAppSettings } from "./appConfig";
import { readSiteSettings } from "./siteSettings";

// Room for a logo at its size limit as base64, plus the other fields.
const MAX_BODY_BYTES = Math.ceil(LOGO_MAX_BYTES / 3) * 4 + 4096;

// The first bytes of each picture format we accept, as base64 of those bytes.
function matchesDeclaredType(logo: LogoUpload): boolean {
  let head: string;
  try {
    head = atob(logo.data.slice(0, 16));
  } catch {
    return false;
  }
  if (logo.type === "image/png") return head.startsWith("\x89PNG\r\n\x1a\n");
  if (logo.type === "image/jpeg") return head.startsWith("\xff\xd8\xff");
  return head.startsWith("RIFF") && head.slice(8, 12) === "WEBP";
}

// Records a sign-up from the coverdit.org website. Signing up twice with the same
// email for the same audience is accepted, so the response never reveals whether an
// email was already on the list.
export async function createSignup(c: Context<{ Bindings: Env }>) {
  const raw = await c.req.text();
  if (raw.length > MAX_BODY_BYTES) {
    return c.json({ error: "too_large" }, 413);
  }

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return c.json({ error: "invalid_json" }, 400);
  }

  // The form has a field people cannot see. Scripts that fill every field give
  // themselves away; answer as if it worked and store nothing.
  if (
    typeof body === "object" &&
    body !== null &&
    "website" in body &&
    body.website
  ) {
    return c.json({ ok: true });
  }

  const parsed = SignupRequestSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      {
        error: "invalid_request",
        // Report "logo" rather than "logo.data" so the form can mark one field.
        fields: [...new Set(parsed.error.issues.map((i) => String(i.path[0])))],
      },
      400,
    );
  }
  const signup = parsed.data;
  const logo = signup.kind === "organization" ? signup.logo : undefined;
  if (logo && !matchesDeclaredType(logo)) {
    return c.json({ error: "invalid_request", fields: ["logo"] }, 400);
  }

  const org = signup.kind === "organization" ? signup : null;
  // A business sent from the app by someone signed in is theirs to manage once an
  // admin approves it. The session decides this, never the email typed in the form.
  const applicant = org ? await currentUser(c) : null;
  // Find the pin now, so an admin sees it when reviewing. Not finding one is fine.
  const pin = org ? await geocode(org) : null;

  let confirmation = false;
  const insert = getDb(c.env.DATABASE_URL)
    .insert(signups)
    .values({
      kind: signup.kind,
      email: signup.email,
      name: signup.kind === "organization" ? signup.contactName : signup.name,
      organizationName:
        signup.kind === "organization" ? signup.organizationName : null,
      organizationType:
        signup.kind === "organization" ? signup.organizationType : null,
      phone: signup.kind === "organization" ? signup.phone || null : null,
      postalCode: signup.postalCode || null,
      source: signup.source || null,
      address: org?.address ?? null,
      city: org?.city ?? null,
      state: org?.state ?? null,
      category: org?.category ?? null,
      categoryOther:
        org?.category === "other" ? org.categoryOther || null : null,
      website: org?.websiteUrl || null,
      description: org?.description || null,
      hours: org?.hours || null,
      latitude: pin?.latitude ?? null,
      longitude: pin?.longitude ?? null,
      logoData: logo?.data ?? null,
      logoType: logo?.type ?? null,
      // Kept only on a new row: the update below leaves it alone.
      createdByUserId: applicant?.id ?? null,
    });

  if (org) {
    // A business signing up again replaces what it sent before, until an admin has
    // approved it. That is how a business from the old waitlist adds its address.
    // After approval nothing changes, so what is public stays as it was reviewed.
    const saved = await insert
      .onConflictDoUpdate({
        target: [signups.kind, signups.email],
        set: {
          address: sql`excluded.address`,
          city: sql`excluded.city`,
          state: sql`excluded.state`,
          postalCode: sql`excluded.postal_code`,
          category: sql`excluded.category`,
          categoryOther: sql`excluded.category_other`,
          website: sql`excluded.website`,
          description: sql`excluded.description`,
          hours: sql`excluded.hours`,
          latitude: sql`excluded.latitude`,
          longitude: sql`excluded.longitude`,
          logoData: sql`coalesce(excluded.logo_data, ${signups.logoData})`,
          logoType: sql`coalesce(excluded.logo_type, ${signups.logoType})`,
          // A new logo from the form takes the place of one sent from the app.
          logoKey: sql`case when excluded.logo_data is null then ${signups.logoKey} end`,
        },
        setWhere: isNull(signups.approvedAt),
      })
      // xmax is 0 only on a row this statement made, so an email goes out once
      // per sign-up. Otherwise the form could be used to send mail to anyone,
      // over and over.
      .returning({ fresh: sql<boolean>`xmax = 0`, id: signups.id });
    const [{ business }, site] = await Promise.all([
      readAppSettings(c.env.DATABASE_URL),
      readSiteSettings(c.env.DATABASE_URL),
    ]);
    // Whether a business signing up is emailed at all, never whether this one
    // was: that would tell a stranger if an address had signed up before.
    confirmation =
      business.confirmationEmailEnabled && emailProvider(c.env) !== null;
    const made = saved[0]?.fresh ? saved[0] : null;
    // Came from the link a person showed or sent them: keep which, so an
    // admin sees who brought the business in. The first sign-up from a link
    // is the one kept.
    if (made && org.ref) {
      await getDb(c.env.DATABASE_URL)
        .update(businessSuggestions)
        .set({ signupId: made.id })
        .where(
          and(
            eq(businessSuggestions.id, org.ref),
            isNull(businessSuggestions.signupId),
          ),
        );
    }
    if (made) {
      // The business can get its wall ready while it waits. Someone signed in
      // manages it from now; anyone else is sent a one-time code, which only the
      // holder of the address can use. None of it is public before approval.
      let setup: { code: string; days: number } | "signed_in" | undefined;
      if (business.setupBeforeApproval) {
        if (applicant) {
          await getDb(c.env.DATABASE_URL)
            .insert(wallManagers)
            .values({ signupId: made.id, userId: applicant.id })
            .onConflictDoNothing();
          setup = "signed_in";
        } else if (confirmation) {
          const { code, days } = await createInvite(c.env, {
            signupId: made.id,
            email: org.email,
            send: false,
            approved: false,
          });
          setup = { code, days };
        }
      }
      if (confirmation) {
        const sending = sendEmail(
          c.env,
          signupConfirmation({
            to: org.email,
            contactName: org.contactName,
            organizationName: org.organizationName,
            contactEmail: site.contactEmail,
            setup,
          }),
        );
        // Sent after the answer, so a slow email service never slows the form.
        try {
          c.executionCtx.waitUntil(sending);
        } catch {
          await sending;
        }
      }
    }
  } else {
    await insert.onConflictDoNothing();
  }

  logger.info("signup_created", {
    kind: signup.kind,
    logo: Boolean(logo),
    pin: Boolean(pin),
  });
  return c.json({ ok: true, confirmation });
}
