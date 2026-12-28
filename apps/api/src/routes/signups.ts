import {
  LOGO_MAX_BYTES,
  type LogoUpload,
  SignupRequestSchema,
} from "@coverdit/shared";
import { isNull, sql } from "drizzle-orm";
import type { Context } from "hono";
import { getDb } from "../db/client";
import { signups } from "../db/schema";
import type { Env } from "../env";
import { logger } from "../lib/logger";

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
      logoData: logo?.data ?? null,
      logoType: logo?.type ?? null,
    });

  if (logo) {
    // An organization already on the list can add or replace its logo, but only
    // until it has been approved. After that the logo on the website stays as it
    // is, so nobody who knows the email can swap it.
    await insert.onConflictDoUpdate({
      target: [signups.kind, signups.email],
      set: {
        logoData: sql`excluded.logo_data`,
        logoType: sql`excluded.logo_type`,
      },
      setWhere: isNull(signups.approvedAt),
    });
  } else {
    await insert.onConflictDoNothing();
  }

  logger.info("signup_created", { kind: signup.kind, logo: Boolean(logo) });
  return c.json({ ok: true });
}
