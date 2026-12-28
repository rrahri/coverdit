# Getting set up on Coverdit

A checklist for a developer joining the project.

## 1. Access to request
- **GitHub:** write access to `rrahri/coverdit` (send your GitHub username to the repo owner). Branch from `main` and open pull requests against it.
- **Neon (Postgres):** an invite to the project, or your own development branch and its connection string.
- **Stripe:** an invite to the Stripe account in test mode. You only need test keys.
- **Cloudflare:** an invite to the account, only if you will deploy the API.
- **Sentry:** an invite to the project. Optional for local work.

## 2. Install on your machine
- Git
- Node 20.12 or newer
- pnpm 9 (run `corepack enable`)
- Stripe CLI (to forward test webhooks to your local API)
- For the mobile app: a development build of Coverdit on your phone or simulator (ask for the latest one, or see the README). Expo Go does not work with this app.

## 3. Secret values
These are shared through a password manager, never by email or chat. They go in `apps/api/.dev.vars`, which is ignored by git. Never commit them.
- `DATABASE_URL` (Neon connection string)
- `STRIPE_SECRET_KEY` (starts with `sk_test_`)
- `STRIPE_WEBHOOK_SECRET` (printed by `stripe listen` on your own machine)
- `SENTRY_DSN` (optional)
- `ALLOWED_ORIGINS` (optional; only if a browser client calls the API)

The mobile app reads `EXPO_PUBLIC_API_URL` (defaults to `http://localhost:8787`) and `EXPO_PUBLIC_SENTRY_DSN`. These are public by design.

## 4. First run
```bash
git clone https://github.com/rrahri/coverdit.git && cd coverdit
pnpm install
cp .env.example apps/api/.dev.vars          # then fill in the values from section 3
pnpm --filter @coverdit/api db:migrate      # creates the tables
pnpm api:dev                                # API at http://localhost:8787
```

In a second terminal, forward Stripe test webhooks:
```bash
stripe listen --forward-to localhost:8787/webhooks/stripe
```

In a third, start the mobile app:
```bash
pnpm mobile:start
```

### On a real phone or the Android emulator
There, `localhost` means the phone or emulator, not your computer, so the app shows "API unreachable".

- **Real phone:** connect it to the same Wi-Fi as your computer. Start the API with `pnpm api:dev --ip 0.0.0.0` so other devices can reach it, and create `apps/mobile/.env.local` (ignored by git) with your computer's network address:
  ```
  EXPO_PUBLIC_API_URL=http://192.168.1.20:8787
  ```
- **Android emulator:** use `http://10.0.2.2:8787` as the address instead.

Restart `pnpm mobile:start` after changing the file.

You are set up when the app's home screen shows "API ok (coverdit-api)".

## 5. Before you open a pull request
- Run `pnpm typecheck` and `pnpm lint`, plus `pnpm mobile:bundle` if you changed the mobile app, `packages/shared` or dependencies. CI runs all three on every pull request.
- Read `README.md` and `CLAUDE.md` for the project rules: no secrets in git, schema changes through Drizzle migrations, shared types in `packages/shared`.
- The UX specs in `docs/ux/` are drafts. None of those components are built yet.
