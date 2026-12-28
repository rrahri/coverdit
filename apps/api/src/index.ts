import * as Sentry from "@sentry/cloudflare";
import { Hono } from "hono";
import { cors } from "hono/cors";
import type { Env } from "./env";
import { logger } from "./lib/logger";
import { health } from "./routes/health";
import { createSignup } from "./routes/signups";
import { stripeWebhook } from "./routes/stripe";
import { appleAppSiteAssociation, assetLinks } from "./routes/wellKnown";

const app = new Hono<{ Bindings: Env }>();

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
app.post("/webhooks/stripe", stripeWebhook);
app.get("/.well-known/apple-app-site-association", appleAppSiteAssociation);
app.get("/.well-known/assetlinks.json", assetLinks);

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
