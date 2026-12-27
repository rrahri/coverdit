# Deploying from GitHub

Everything deploys from GitHub Actions. Nothing has to be built on a developer's machine.

## What runs when

| Event | Workflow | Result |
|---|---|---|
| Any pull request, any push to `main` | `ci.yml` | Typecheck, lint, and a check that the iOS and Android JavaScript bundles build |
| Pull request touching the mobile app | `mobile.yml` | Over-the-air (OTA) update on branch `pr-<number>` |
| Push to `main` touching the mobile app | `mobile.yml` | OTA update on the `preview` channel |
| Manual run, action `update-production` | `mobile.yml` | OTA update on the `production` channel |
| Manual run, action `build` | `mobile.yml` | Binary built on Expo's servers, for the chosen platform and profile |
| Push to `main` touching the API, or manual run | `api.yml` | Database migrations applied, then the Worker deployed |

"Touching the mobile app" and "touching the API" both include `packages/shared` and the lockfile.

Production OTA updates and binary builds are manual on purpose. Start them from the repository's Actions tab with **Run workflow**.

## One-time setup

Until these secrets exist, the mobile and API workflows skip their work and report why in the run summary. Only a repository admin can add them, under Settings, Secrets and variables, Actions.

| Secret | Used by | Where it comes from |
|---|---|---|
| `EXPO_TOKEN` | `mobile.yml` | expo.dev, Account settings, Access tokens |
| `CLOUDFLARE_API_TOKEN` | `api.yml` | Cloudflare dashboard, API tokens, "Edit Cloudflare Workers" template |
| `CLOUDFLARE_ACCOUNT_ID` | `api.yml` | Cloudflare dashboard, Workers overview |
| `DATABASE_URL` | `api.yml` | Neon project, connection string for the production branch |

The Worker's own runtime secrets (`DATABASE_URL`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `SENTRY_DSN`) are separate. Set them once with `wrangler secret put`, as described in the README.

Before `EXPO_TOKEN` is added, the mobile app also needs:

1. `eas init` run once in `apps/mobile`, which links the app to an Expo project and writes the project ID into `app.json`.
2. Store credentials created once with `eas credentials`. Expo keeps them for later cloud builds.
3. These build-time values set as EAS environment variables, read by `apps/mobile/app.config.ts`:
   - `GOOGLE_IOS_URL_SCHEME`: the reversed iOS OAuth client ID from Google Cloud. Google sign-in on iOS does not work without it.
   - `GOOGLE_MAPS_ANDROID_API_KEY`: required for maps on Android.
   - `GOOGLE_MAPS_IOS_API_KEY`: optional. Without it, iOS uses Apple Maps only.

## Runtime version

`app.json` uses the `appVersion` policy: an update is delivered only to binaries whose app version matches. Whenever a change touches native code, bump `version` in `app.json` and ship a new build before publishing updates. Skipping the bump can send JavaScript to a binary that lacks the native code it calls.

## Updates versus builds

An OTA update replaces JavaScript and assets only. Anything native needs a new binary: a new native module, a permission, a config plugin, or an Expo SDK upgrade. After a change like that, run a build, install it, and only then publish updates for it.

Build profiles live in `apps/mobile/eas.json`:

| Profile | For | Channel |
|---|---|---|
| `development` | Day-to-day work with a development client | `development` |
| `preview` | Internal testers | `preview` |
| `production` | Store submission | `production` |
