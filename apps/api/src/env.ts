export interface Env {
  // The website files in apps/web/public.
  ASSETS: Fetcher;
  // Photos and videos of wall items. Unset switches uploads off.
  MEDIA?: R2Bucket;
  DATABASE_URL: string;
  STRIPE_SECRET_KEY: string;
  STRIPE_WEBHOOK_SECRET: string;
  SENTRY_DSN?: string;
  // Comma-separated browser origins allowed by CORS. Empty or unset allows none.
  ALLOWED_ORIGINS?: string;
  // Apple Developer Team ID, used in the universal-links file. Unset means not served.
  APPLE_TEAM_ID?: string;
  // Comma-separated SHA-256 fingerprints of the Android signing certificates.
  ANDROID_SHA256_CERT_FINGERPRINTS?: string;
  // Public by design: sent to the app so it can talk to Stripe and Google. Unset
  // switches off payments or Google sign-in.
  STRIPE_PUBLISHABLE_KEY?: string;
  GOOGLE_WEB_CLIENT_ID?: string;
  GOOGLE_IOS_CLIENT_ID?: string;
  // Comma-separated emails allowed to set up and use an admin account. Unset means
  // nobody can. Kept as a secret so the list is not in the repository.
  ADMIN_EMAILS?: string;
  // Shared out of band with the people on ADMIN_EMAILS. Needed once, to set a
  // password. Unset means no admin account can be set up.
  ADMIN_SETUP_CODE?: string;
}
