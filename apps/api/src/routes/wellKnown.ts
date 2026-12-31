import type { Context } from "hono";
import type { Env } from "../env";
import {
  APPLE_PAY_DOMAIN_FILE,
  STRIPE_APPLE_PAY_DOMAIN_FILE,
} from "../lib/applePayDomainFile";

// These must match `ios.bundleIdentifier` and `android.package` in apps/mobile/app.json.
export const IOS_BUNDLE_ID = "com.coverdit.app";
const ANDROID_PACKAGE = "com.coverdit.app";

// iOS fetches this from https://coverdit.org/.well-known/apple-app-site-association to
// confirm the app may open links to the domain (universal links).
export function appleAppSiteAssociation(c: Context<{ Bindings: Env }>) {
  const teamId = c.env.APPLE_TEAM_ID?.trim();
  if (!teamId) return c.json({ error: "not_configured" }, 404);

  return c.json({
    applinks: {
      details: [
        {
          appIDs: [`${teamId}.${IOS_BUNDLE_ID}`],
          components: [{ "/": "/*" }],
        },
      ],
    },
  });
}

// Android fetches this from https://coverdit.org/.well-known/assetlinks.json to verify
// the same thing (App Links).
export function assetLinks(c: Context<{ Bindings: Env }>) {
  const fingerprints = (c.env.ANDROID_SHA256_CERT_FINGERPRINTS ?? "")
    .split(",")
    .map((f) => f.trim())
    .filter(Boolean);
  if (fingerprints.length === 0) {
    return c.json({ error: "not_configured" }, 404);
  }

  return c.json([
    {
      relation: ["delegate_permission/common.handle_all_urls"],
      target: {
        namespace: "android_app",
        package_name: ANDROID_PACKAGE,
        sha256_cert_fingerprints: fingerprints,
      },
    },
  ]);
}

// Apple fetches this from
// https://coverdit.org/.well-known/apple-developer-merchantid-domain-association.txt
// to confirm the domain is ours before Apple Pay may be offered on the website.
export function applePayDomainAssociation(c: Context<{ Bindings: Env }>) {
  return c.text(APPLE_PAY_DOMAIN_FILE);
}

// Stripe and Apple fetch this from
// https://coverdit.org/.well-known/apple-developer-merchantid-domain-association
// when coverdit.org is added in Stripe under Payment method domains, which is
// what lets the Give page show Apple Pay.
export function stripeApplePayDomainAssociation(c: Context<{ Bindings: Env }>) {
  return c.text(STRIPE_APPLE_PAY_DOMAIN_FILE);
}
