# Coverdit: project brief for Claude Code

## What this is
Coverdit is a mobile app (Expo / React Native) backed by an API on Cloudflare Workers, with data in Neon Postgres, payments through Stripe, and errors and logs in Sentry.

## Layout
- `apps/mobile`: Expo SDK 58 app using Expo Router (file-based routes in `app/`). Static config is in `app.json`; `app.config.ts` adds the plugins that need build-time values. Native modules already in the binary: updates, dev client, location, maps, Apple and Google sign-in, Stripe payments (Apple Pay and Google Pay), camera, image picker, notifications, secure store, speech, SVG, image, fonts, splash screen, Reanimated, gesture handler, haptics, localization, web browser, device, crypto. Stripe identity checks and bank onboarding open Stripe's hosted pages in the web browser module; the native Stripe Identity SDK is left out because it needs a newer Stripe payments SDK than Expo SDK 58 pins. Also: video, blur, gradients, network status, file system, sharing, clipboard, review prompt, keyboard control and async storage. Adding or removing a native module needs a new build and a bump of `version` in `app.json`, which is the update runtime version.
- `apps/api`: Cloudflare Worker using Hono. Entry point `src/index.ts`.
  - `src/routes/`: HTTP handlers. Stripe webhook lives in `routes/stripe.ts`. `routes/wellKnown.ts` serves the files that let `https://coverdit.org` links open the app.
  - Production hostnames are `api.coverdit.org` (API) and `coverdit.org` (website and link files), set in `wrangler.jsonc`. `www.coverdit.org` redirects to `coverdit.org`. The Worker code runs before the website files and falls back to them through the `ASSETS` binding.
  - `routes/auth.ts` signs people in to the mobile app with Apple or Google (`lib/idTokens.ts` checks the signed token), or with an email and a password kept in `user_passwords` (the email is unchecked, so never attach a password to an existing account) and gives the app a session token; protect a route with `requireUser` from `lib/userAuth.ts`. `routes/gifts.ts` starts gifts: the API works out the amount, and only the Stripe webhook marks one paid. `routes/appConfig.ts` serves the settings an admin can change in the app. See `docs/mobile.md`.
  - `routes/signups.ts` stores website sign-ups in the `signups` table. These are separate from app accounts. An organization may send a logo; `routes/partners.ts` serves only the logos of sign-ups whose `approved_at` is set, which is done by hand in SQL until the admin console exists.
  - `src/db/`: Drizzle schema and the Neon client. Migrations live in `apps/api/drizzle/`, written by `db:generate`.
  - `routes/admin.ts` is the admin portal's API under `/admin/api`; its pages are `apps/web/public/admin/`. Admins are the emails in the `ADMIN_EMAILS` secret, who set a password once with `ADMIN_SETUP_CODE`. Every admin route except setup and login goes through `requireAdmin`, and every change an admin makes is written to `audit_log` with `recordAudit`. Settings an admin can change live in the `settings` table; the website reads them from `/site-settings`.
  - `routes/merchants.ts` lists approved businesses for the partner map at `/map` (`apps/web/public/map.*`). A business gets its pin from `lib/geocode.ts` when it signs up. A pin means "partner", never "something is available here"; availability belongs to the wall.
  - Walls: `routes/wall.ts` serves a business's wall (`/merchants/:id/wall`), claiming and tickets; `routes/business.ts` is what a business does to its own wall, only for accounts in `wall_managers`. An admin fills that in, and approving a sign-up adds the app account that sent it (`signups.created_by_user_id`, set from the session only when the row is first made, never from the typed email). `GET /business` also returns the person's sign-ups still waiting and each wall's first steps (`CHECKLIST_STEPS` in `packages/shared`), which depend on the kind of business and on settings. One covered item waiting is one row in `wall_units`; a held unit whose `held_until` has passed counts as waiting again, so always count with `unitIsWaiting` from `routes/wall.ts`. Only the Stripe webhook puts a giver's items on a wall. A wall is also a web page at `/wall/<id>` (`apps/web/public/wall.*`), the same link that opens the app's wall screen when the app is installed. Claiming works signed in or as a guest: a guest is a phone or browser that sends a random value it keeps in the `x-coverdit-guest` header, stored only as a hash in `wall_units.held_by_guest`, with its own tighter limits in the wall settings (`guest*`). Go through `requireClaimer` in `routes/wall.ts` for anything a guest may do. An item's photo or video is a file in the private R2 bucket bound as `MEDIA`, served by `getWallMedia` with byte ranges; check an upload's first bytes, never its claimed type. A business's logo is either base64 in its `signups` row (sent with the website form) or a file in `MEDIA` named by `logo_key` (sent from the app); read either through `lib/logo.ts`, and treat `logo_type` as "has a logo".
  - A business signs up in four steps, the same four on the website (`apps/web/public/signup.html`, `app.js`) and in the app (`apps/mobile/app/business.tsx`); keep them in step. `routes/signupPrefill.ts` and `lib/prefill.ts` read a business's website through OpenRouter (`OPENROUTER_API_KEY`) to suggest the form's answers: the page is untrusted text, only public addresses are fetched, and `prefill_requests` keeps each visitor and each day within limits. `lib/email.ts` sends email through Cloudflare Email Service (the `EMAIL` binding) or Resend (`RESEND_API_KEY`), chosen by `EMAIL_PROVIDER`; it never throws, and a business is emailed once, when its sign-up row is first made. Email bodies live in `lib/emails/` and escape everything a stranger typed.
  - `routes/addresses.ts` serves address suggestions (`/address-suggest`) to the website's and the app's business sign-up; `lib/addressSuggest.ts` is the only file that knows which service answers them.
  - Website pages are plain files in `apps/web/public/`. `site.js` builds the shared header links and menu on every page and is wrapped in a function because page scripts share one global scope; do the same for any new page script loaded beside `app.js`.
  - `src/lib/`: shared server utilities. Only `logger.ts` so far; Sentry is set up in `src/index.ts`.
- `apps/web`: the coverdit.org website. Plain HTML, CSS and JavaScript in `public/`, with no build step. The API Worker serves it as static assets (`assets` in `apps/api/wrangler.jsonc`), so `pnpm api:dev` runs the site and the API together. Keep its colours in step with the Main Street tokens at the top of `styles.css`, and keep animations inside the `prefers-reduced-motion` rule.
- `packages/ui`: the app's animated components (`src/motion/`) and colour tokens. Every component reads `useMotion()`, which obeys the phone's reduced-motion choice and the admin's settings; use it instead of hard-coded durations, and use these components instead of a bare `Pressable`.
- `packages/shared`: Zod schemas and types used by both the app and the API. Change API contracts here first.
- `.github/workflows/`: CI, mobile OTA updates and builds, API deploys. `docs/deploy.md` explains what runs when and which secrets they need.
- `.claude/skills/native-capability-audit/`: skill that compares the app's features with the native capabilities in its binary. Run it before a store build and when a feature spec changes.
- `docs/mobile.md`: setting up the mobile app, its videos, payments and updates.
- `docs/store-assets.md` and `tools/store-screenshots/`: the App Store screenshots, made by `node tools/store-screenshots/make.mjs`. `EXPO_PUBLIC_DEMO=1` starts the app with the made-up sample content in `apps/mobile/lib/demo.ts`, for captures only; when an API call is added to `lib/api.ts`, add its stand-in there too.
- `docs/ux/`: draft UX specs for transitions and loading states. The ones already built are in `packages/ui`.

## Commands
- Install: `pnpm install`
- API locally: `pnpm api:dev` (reads `apps/api/.dev.vars`)
- Mobile: `pnpm mobile:start`
- Check that the mobile app bundles: `pnpm mobile:bundle`
- Typecheck everything: `pnpm typecheck`
- Tests: `pnpm test` (Vitest; API tests run against an in-memory Postgres with the real migrations applied)
- Lint and format: `pnpm lint` (fix with `pnpm lint:fix`)
- Database migrations: `pnpm --filter @coverdit/api db:generate` then `db:migrate` (reads `DATABASE_URL` from the environment, else `apps/api/.dev.vars`)
- Deploy API: `pnpm api:deploy` from the root. Inside `apps/api` use `pnpm run deploy`, since `pnpm deploy` is a different built-in command.

## Rules
- Never commit secrets. Local values go in `apps/api/.dev.vars`; production values go in `wrangler secret put`.
- Verify every Stripe webhook signature with `constructEventAsync` before acting on the event. Stripe retries, so the webhook records each event id in the `stripe_events` table and handles it once; keep new handlers behind that check.
- CORS allows only the origins in `ALLOWED_ORIGINS`. Do not go back to a wildcard.
- Schema changes go through Drizzle migrations, never hand-edited SQL in Neon.
- Shared request and response types belong in `packages/shared`, not duplicated in the app or the API.
- Keep Workers code free of Node-only APIs unless `nodejs_compat` covers them.
- Log through `src/lib/logger.ts`. Do not log request bodies, card data, or tokens.
- The user experience is configurable by an admin or superadmin without an app release. Treat the timings, thresholds and on/off choices in `docs/ux/` as defaults read from settings, never as hard-coded constants, and put new user-facing behaviour behind a setting where a reasonable admin might want to change it. The app's settings are `AppSettingsSchema` in `packages/shared`, edited in the admin portal under App; give every new field a default. A superadmin role is not built yet.
- Before finishing a change: run `pnpm typecheck`, `pnpm lint` and `pnpm test`.
- Never log or return a password, setup code or session cookie value. Store only hashes of them.

## Status
Early scaffold. Vitest covers the admin portal's API (`apps/api/src/admin.test.ts`), the mobile app's (`apps/api/src/mobile.test.ts`) and walls (`apps/api/src/wall.test.ts`); add tests beside new business logic.
