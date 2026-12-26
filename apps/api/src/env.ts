export interface Env {
  DATABASE_URL: string;
  STRIPE_SECRET_KEY: string;
  STRIPE_WEBHOOK_SECRET: string;
  SENTRY_DSN?: string;
  // Comma-separated browser origins allowed by CORS. Empty or unset allows none.
  ALLOWED_ORIGINS?: string;
}
