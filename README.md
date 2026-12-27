# Coverdit

Mobile app (Expo) with an API on Cloudflare Workers, Neon Postgres, Stripe, and Sentry.

New to the project? Start with [CONTRIBUTING.md](CONTRIBUTING.md) for the access, tools and secrets you need.

## Prerequisites
- Node 20.12+
- pnpm 9 (`corepack enable`)
- Accounts: Cloudflare, Neon, Stripe (test mode), Sentry
- For the mobile app: a development build installed on a device or simulator. Expo Go does not work, because the app includes native modules it lacks. Create one with a manual `build` run of the Mobile workflow (profile `development`), or locally with `pnpm --filter @coverdit/mobile ios` / `android`.

## Setup
```bash
pnpm install
cp .env.example apps/api/.dev.vars   # then fill in real test values
```

## Run
```bash
pnpm api:dev          # API at http://localhost:8787
pnpm mobile:start     # Expo dev server
```

Forward Stripe test webhooks to the local API with the Stripe CLI:
```bash
stripe listen --forward-to localhost:8787/webhooks/stripe
```

## Check
```bash
pnpm typecheck
pnpm lint
pnpm mobile:bundle    # builds the iOS and Android JavaScript bundles
```

## Deploy
Merges to `main` deploy through GitHub Actions once the repository secrets are set. See [docs/deploy.md](docs/deploy.md).

To deploy the API by hand:
```bash
cd apps/api
pnpm wrangler secret put DATABASE_URL
pnpm wrangler secret put STRIPE_SECRET_KEY
pnpm wrangler secret put STRIPE_WEBHOOK_SECRET
pnpm wrangler secret put SENTRY_DSN
pnpm wrangler secret put ALLOWED_ORIGINS   # optional, only if a browser client calls the API
pnpm run deploy
```

Use `pnpm run deploy` here, not `pnpm deploy`, which is a different built-in pnpm command. From the repo root, `pnpm api:deploy` does the same thing.

## Database migrations
```bash
pnpm --filter @coverdit/api db:generate   # write SQL for schema changes into apps/api/drizzle/
pnpm --filter @coverdit/api db:migrate    # apply them; reads DATABASE_URL from apps/api/.dev.vars
```

## Working with Claude Code
Clone the repo, install dependencies, then run `claude` in the project root with your own account. `CLAUDE.md` gives Claude the project context.
