export interface Env {
  // The website files in apps/web/public.
  ASSETS: Fetcher;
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
}
