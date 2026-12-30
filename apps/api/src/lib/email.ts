import type { Env } from "../env";
import { logger } from "./logger";

export type Email = {
  to: string;
  subject: string;
  html: string;
  text: string;
};

type Provider = "cloudflare" | "resend";

const DEFAULT_FROM = "Coverdit <hello@coverdit.org>";

// Which service sends email. EMAIL_PROVIDER decides when it is set; otherwise
// Cloudflare when its binding is there, then Resend when its key is. Null means
// email is off, and nothing here fails because of it.
export function emailProvider(env: Env): Provider | null {
  const wanted = env.EMAIL_PROVIDER?.trim().toLowerCase();
  if (wanted === "resend") return env.RESEND_API_KEY ? "resend" : null;
  if (wanted === "cloudflare") return env.EMAIL ? "cloudflare" : null;
  if (env.EMAIL) return "cloudflare";
  if (env.RESEND_API_KEY) return "resend";
  return null;
}

// "Coverdit <hello@coverdit.org>" as its two parts.
function sender(env: Env) {
  const from = env.EMAIL_FROM?.trim() || DEFAULT_FROM;
  const match = /^(.*)<([^<>\s]+@[^<>\s]+)>$/.exec(from);
  return match
    ? { name: (match[1] ?? "").trim() || "Coverdit", email: match[2] as string }
    : { name: "Coverdit", email: from };
}

// Sends one email and reports whether it went. It never throws: a sign-up must not
// fail because an email did. The address is not logged.
export async function sendEmail(env: Env, email: Email): Promise<boolean> {
  const provider = emailProvider(env);
  if (!provider) {
    logger.info("email_off");
    return false;
  }
  const from = sender(env);
  try {
    if (provider === "cloudflare") {
      await env.EMAIL?.send({
        to: email.to,
        from,
        subject: email.subject,
        html: email.html,
        text: email.text,
      });
    } else {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          authorization: `Bearer ${env.RESEND_API_KEY}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          from: `${from.name} <${from.email}>`,
          to: [email.to],
          subject: email.subject,
          html: email.html,
          text: email.text,
        }),
      });
      if (!response.ok) throw new Error(`status ${response.status}`);
    }
    logger.info("email_sent", { provider });
    return true;
  } catch (err) {
    logger.warn("email_failed", {
      provider,
      code: (err as { code?: string }).code,
      message: err instanceof Error ? err.message.slice(0, 200) : "unknown",
    });
    return false;
  }
}
