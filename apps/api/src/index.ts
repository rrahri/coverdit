import * as Sentry from "@sentry/cloudflare";
import { Hono } from "hono";
import { cors } from "hono/cors";
import type { Env } from "./env";
import { getAvatar } from "./lib/avatar";
import { logger } from "./lib/logger";
import { suggestAddress } from "./routes/addresses";
import { admin } from "./routes/admin";
import { getAppConfig } from "./routes/appConfig";
import { auth } from "./routes/auth";
import { getBrandLogo } from "./routes/brand";
import { businessRoutes } from "./routes/business";
import { feedRoutes } from "./routes/feed";
import { giftRoutes } from "./routes/gifts";
import { health } from "./routes/health";
import {
  getGivePlaceLogo,
  listGiveCities,
  listGivePlaces,
  listMerchants,
} from "./routes/merchants";
import {
  prospectLogo,
  runFollowUps,
  unsubscribe,
  wantedRoutes,
} from "./routes/outreach";
import { getPartnerLogo, listPartners } from "./routes/partners";
import { pushRoutes } from "./routes/push";
import { getInviteQr, getTicketQr } from "./routes/qr";
import {
  createSignupPrefill,
  getSignupPrefillStatus,
} from "./routes/signupPrefill";
import { createSignup } from "./routes/signups";
import { getSiteSettings } from "./routes/siteSettings";
import { stripeWebhook } from "./routes/stripe";
import { suggestionRoutes } from "./routes/suggestions";
import { getTeamMedia } from "./routes/teamMedia";
import { getWall, getWallMedia, ticketRoutes, wallRoutes } from "./routes/wall";
import {
  appleAppSiteAssociation,
  applePayDomainAssociation,
  assetLinks,
  stripeApplePayDomainAssociation,
} from "./routes/wellKnown";

export const app = new Hono<{ Bindings: Env }>();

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
app.get("/signup-prefill", getSignupPrefillStatus);
app.post("/signup-prefill", createSignupPrefill);
app.get("/partners", listPartners);
app.get("/partners/:id/logo", getPartnerLogo);
app.get("/merchants", listMerchants);
app.get("/give/places", listGivePlaces);
app.get("/give/cities", listGiveCities);
app.get("/give/places/:id/logo", getGivePlaceLogo);
app.post("/outreach/unsubscribe", unsubscribe);
app.get("/outreach/logo/:key", prospectLogo);
app.route("/give/wanted", wantedRoutes);
app.route("/suggestions", suggestionRoutes);
app.route("/feed", feedRoutes);
app.get("/avatars/:key", getAvatar);
// Pictures on the Team page. The page itself is at /team, a website file.
app.get("/team/media/:key", getTeamMedia);
app.get("/merchants/:id/wall", getWall);
app.get("/address-suggest", suggestAddress);
app.get("/site-settings", getSiteSettings);
// The brand's logo: the one an admin uploaded, or else the website's own file.
app.get("/wordmark.png", getBrandLogo);
// The mobile app.
app.get("/app-config", getAppConfig);
app.route("/auth", auth);
app.route("/gifts", giftRoutes);
app.route("/push", pushRoutes);
app.get("/wall/media/:key", getWallMedia);
// A business's wall as a web page. With the app installed the same link opens it
// there instead.
app.get("/wall/:id{[0-9a-f-]{36}}", (c) =>
  c.env.ASSETS.fetch(new Request(new URL("/wall", c.req.url), c.req.raw)),
);
app.route("/wall", wallRoutes);
app.route("/tickets", ticketRoutes);
app.get("/qr/:code", getTicketQr);
app.get("/qr/invite/:id", getInviteQr);
app.route("/business", businessRoutes);
// The admin portal's API. Its pages are files under apps/web/public/admin.
app.route("/admin/api", admin);
app.post("/webhooks/stripe", stripeWebhook);
app.get("/.well-known/apple-app-site-association", appleAppSiteAssociation);
app.get("/.well-known/assetlinks.json", assetLinks);
app.get(
  "/.well-known/apple-developer-merchantid-domain-association.txt",
  applePayDomainAssociation,
);
app.get(
  "/.well-known/apple-developer-merchantid-domain-association",
  stripeApplePayDomainAssociation,
);

// Anything without a route above is a website file, or a 404 from the file store.
// Pages that moved into the FAQ. Kept so links already shared still work.
app.get("/questions", (c) => c.redirect("/faq", 301));
app.get("/for-businesses", (c) => c.redirect("/faq#businesses", 301));

app.notFound(async (c) => {
  const file = await c.env.ASSETS.fetch(c.req.raw);
  if (!c.req.path.startsWith("/admin")) return file;
  // Keep the admin pages out of search engines and out of shared caches.
  const response = new Response(file.body, file);
  response.headers.set("X-Robots-Tag", "noindex, nofollow");
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("X-Frame-Options", "DENY");
  return response;
});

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
  {
    fetch: app.fetch,
    // Once a day, from the schedule in wrangler.jsonc.
    scheduled: (_event, env, ctx) => {
      ctx.waitUntil(runFollowUps(env));
    },
  } satisfies ExportedHandler<Env>,
);
