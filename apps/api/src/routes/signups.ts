import { SignupRequestSchema } from "@coverdit/shared";
import type { Context } from "hono";
import { getDb } from "../db/client";
import { signups } from "../db/schema";
import type { Env } from "../env";
import { logger } from "../lib/logger";

const MAX_BODY_BYTES = 4096;

// Records a sign-up from the coverdit.org website. Signing up twice with the same
// email for the same audience is accepted and changes nothing, so the response never
// reveals whether an email was already on the list.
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
        fields: parsed.error.issues.map((i) => i.path.join(".")),
      },
      400,
    );
  }
  const signup = parsed.data;

  await getDb(c.env.DATABASE_URL)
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
    })
    .onConflictDoNothing();

  logger.info("signup_created", { kind: signup.kind });
  return c.json({ ok: true });
}
