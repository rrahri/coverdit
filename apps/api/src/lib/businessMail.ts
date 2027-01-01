import { and, eq, isNull } from "drizzle-orm";
import { getDb } from "../db/client";
import { signups, users, wallManagers } from "../db/schema";
import type { Env } from "../env";
import { readSiteSettings } from "../routes/siteSettings";
import { type Email, sendEmail } from "./email";
import { logger } from "./logger";

// Emails the people who run a business (its admins, not the counter staff). A
// business nobody has a sign-in for yet is written to at the address it signed
// up with. It never throws, like the push it goes out beside.
export async function emailBusiness(
  env: Env,
  signupId: string,
  build: (to: {
    to: string;
    organizationName: string;
    contactEmail: string;
  }) => Email,
): Promise<void> {
  try {
    const db = getDb(env.DATABASE_URL);
    const [place] = await db
      .select({ name: signups.organizationName, email: signups.email })
      .from(signups)
      .where(eq(signups.id, signupId))
      .limit(1);
    if (!place) return;
    const admins = await db
      .select({ email: users.email })
      .from(wallManagers)
      .innerJoin(users, eq(users.id, wallManagers.userId))
      .where(
        and(
          eq(wallManagers.signupId, signupId),
          eq(wallManagers.role, "admin"),
          isNull(users.hiddenAt),
        ),
      );
    const to = new Set(
      (admins.length > 0 ? admins.map((a) => a.email) : [place.email])
        .filter((email): email is string => Boolean(email))
        .map((email) => email.toLowerCase()),
    );
    if (to.size === 0) return;
    const site = await readSiteSettings(env.DATABASE_URL);
    for (const address of to) {
      await sendEmail(
        env,
        build({
          to: address,
          organizationName: place.name ?? "",
          contactEmail: site.contactEmail,
        }),
      );
    }
  } catch (err) {
    logger.warn("business_email_failed", {
      error: err instanceof Error ? err.name : "unknown",
    });
  }
}
