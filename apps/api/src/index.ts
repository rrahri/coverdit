import * as Sentry from "@sentry/cloudflare";
import { Hono } from "hono";
import { cors } from "hono/cors";
import type { Env } from "./env";
import { logger } from "./lib/logger";
import { health } from "./routes/health";
import { getPartnerLogo, listPartners } from "./routes/partners";
import { createSignup } from "./routes/signups";
import { stripeWebhook } from "./routes/stripe";
import { appleAppSiteAssociation, assetLinks } from "./routes/wellKnown";

const app = new Hono<{ Bindings: Env }>();

// www.coverdit.org is an alias. Send it to the same path on coverdit.org so there is
// one address for the site and for links that open the app.
app.use("*", async (c, next) => {
  const url = new URL(c.req.url);
  if (url.hostname.startsWith("www.")) {
    url.hostname = url.hostname.slice(4);
    return c.redirect(url.toString(), 301);
  }
  await next();
});

// Native mobile clients do not send an Origin header and are unaffected by CORS.
// Browser clients are allowed only from the origins listed in ALLOWED_ORIGINS.
app.use("*", (c, next) => {
  const allowed = (c.env.ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);
  return cors({
    origin: (origin) => (allowed.includes(origin) ? origin : null),
  })(c, next);
});
app.get("/health", health);
app.post("/signups", createSignup);
app.get("/partners", listPartners);
app.get("/partners/:id/logo", getPartnerLogo);
app.post("/webhooks/stripe", stripeWebhook);
app.get("/.well-known/apple-app-site-association", appleAppSiteAssociation);
app.get("/.well-known/assetlinks.json", assetLinks);

// Anything without a route above is a website file, or a 404 from the file store.
app.notFound((c) => c.env.ASSETS.fetch(c.req.raw));

app.onError((err, c) => {
  logger.error("unhandled_error", { message: err.message, path: c.req.path });
  Sentry.captureException(err);
  return c.json({ error: "internal_error" }, 500);
});

export default Sentry.withSentry(
  (env: Env) => ({
    dsn: env.SENTRY_DSN,
    tracesSampleRate: 0.1,
  }),
  app,
);
