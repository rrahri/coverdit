# Deploying from GitHub

Everything deploys from GitHub Actions. Nothing has to be built on a developer's machine.

## What runs when

| Event | Workflow | Result |
|---|---|---|
| Any pull request, any push to `main` | `ci.yml` | Typecheck, lint, tests, and a check that the iOS and Android JavaScript bundles build |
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

The Worker also needs the R2 bucket `coverdit-media` to exist on the Cloudflare account
(R2, Create bucket; keep it private). It holds the photos and videos businesses add to
wall items, and a deploy fails without it.

The Worker's own runtime secrets (`DATABASE_URL`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `SENTRY_DSN`) are separate. Set them once with `wrangler secret put`, as described in the README.

`docs/mobile.md` lists everything the mobile app needs, in order. Updates and builds are skipped or stopped until these are done:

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

## Domain

`coverdit.org` is on the same Cloudflare account as the Worker. `apps/api/wrangler.jsonc` routes two hostnames to it, and the first deploy creates their DNS records:

| Hostname | Serves |
|---|---|
| `api.coverdit.org` | The API. Preview and production builds and OTA updates use this address. |
| `coverdit.org` | Only the two link files below, until a website exists. |

### Website

`www.coverdit.org` is attached to the same Worker and redirects to `coverdit.org`.

`coverdit.org` serves the pages in `apps/web/public`: the landing page at `/` and the
sign-up form at `/signup`. They ship with the API Worker, so the API workflow deploys
them, and a change under `apps/web` triggers it.

The sign-up form posts to `/signups`, which writes to the `signups` table. To read the
list, query that table in Neon. The first deploy applies the migration that creates it.

### Admin portal

`https://coverdit.org/admin/` is the admin portal. Nothing on the website links to it
and it asks search engines not to list it. Admins can review sign-ups, approve an
organization (which puts its logo on the home page), write and switch on the trust
signals, change the contact email, and see a log of what admins did.

Admins can hide a website sign-up or an app account instead of deleting it, and bring
it back later from the "Hidden" filter. A hidden organization is off the home page and
the map but keeps its approval, logo and pin. A hidden app account is signed out
everywhere and cannot sign in; its gifts and sign-in methods are kept.

A business's wall is managed from the mobile app by the accounts an admin names under
Sign-ups, "Who manages the wall". The person must have signed in to the app once so the
account exists. A business cannot be deleted while an item a giver paid for is still
waiting on its wall; hide it instead. `docs/mobile.md` describes walls and claiming.

Admins can also delete a website sign-up, or a person's account in the mobile app
(the "App accounts" tab). Both are for good: there is no undo and no archive. Deleting
an app account removes every way the person signs in and signs out every phone, and
the same email can then sign up again. Their gifts stay, with no link to them, because
money records must be kept; their customer record in Stripe is not removed. The
activity log keeps the email or name of what was deleted and who deleted it.

Two Worker secrets control who gets in. Set both in the Cloudflare dashboard under
Workers & Pages → `coverdit-api` → Settings → Variables and Secrets, as type Secret:

| Secret | Value |
| --- | --- |
| `ADMIN_EMAILS` | The admins' email addresses, separated by commas. |
| `ADMIN_SETUP_CODE` | A long random phrase. Give it to the admins privately. |

Each admin then opens `/admin/`, chooses "Set up your admin account", and enters their
email, a password of at least 12 characters, and the setup code. That works once per
email. There is no email verification: the setup code is what proves the person is who
you think. After both admins are set up, delete `ADMIN_SETUP_CODE` so no further account
can be created, or change it before adding someone new.

- Removing an email from `ADMIN_EMAILS` locks that admin out at once.
- Five wrong passwords lock an account for 15 minutes.
- A sign-in lasts 12 hours.
- There is no "forgot password" yet. To reset one, delete that row from the `admins`
  table in Neon and have the person set up again with the setup code.

#### Logos and the logo strip

An organization can send a logo when it signs up. The logo is stored with the sign-up
and is not public. The home page shows a strip of logos only for organizations that
have been approved, and hides the strip while there are none. Six or more scroll.

Approve one in the admin portal, under Sign-ups. The same thing in SQL, if the portal
is not available:

```sql
update signups set approved_at = now()
where kind = 'organization' and email = 'owner@example.org';
```

To take one down again, set `approved_at` to `null`. Each logo picture is cached for an
hour; how long the lists are reused is the setting described under the partner map. Once approved, a repeat sign-up cannot replace
the logo.

Sign-ups from the Atlanta section carry `source = 'atlanta'`.

#### Trust signals and contact email

The home page has a "Why you can trust Coverdit" section that stays hidden until an
admin writes a trust signal and switches it on in the admin portal, under Website. The
contact email is changed in the same place.

The pages show `hello@coverdit.org`. Set up Cloudflare Email Routing for that address,
or mail to it bounces.

The form has no CAPTCHA. It has a hidden field that catches simple scripts; add
Cloudflare Turnstile or a rate-limiting rule on `/signups` before advertising the page.

#### Business sign-up and the partner map

A business signing up gives its street address, city, state, ZIP code and what kind of
place it is. The API looks the address up once, with the US Census Bureau's free
geocoder, and stores where it is. If the address is not found the sign-up is still
saved, and the admin portal marks it "No pin yet".

`https://coverdit.org/map` shows every business that is approved, has a pin and has
not been hidden. It opens on the whole country and groups pins as you zoom out.
"Near me" uses the browser's location, which stays in the browser. A pin means the
place is a partner; it does not say what is on its wall.

In the admin portal, under Sign-ups, each business has:

- **Approve / Remove approval**: on or off the map (and the logo strip).
- **Hide from map / Show on map**: keeps the approval but takes the pin off.
- **Move pin / Place pin by hand**: drag the pin on a small map and save.
- **Look up address again**: shown when the first lookup found nothing.

An approval, hide or delete shows on the website and in the app the next time the map,
list or logo strip is loaded. The app reloads its list each time the Places tab is
opened. To have phones and browsers reuse a list for a while instead, which saves a
database query per visit, choose a time in the admin portal under Website, "How soon
changes show" (up to one hour).

None of this needs an account or a key. The services it relies on:

| What | Service | Used by |
| --- | --- | --- |
| Address to map position | `geocoding.geo.census.gov` | The API, once per business sign-up |
| Map drawing | MapLibre GL JS 5.24.2 from `unpkg.com`, pinned by integrity hash | `/map`, admin pin editor |
| Map imagery | `tiles.openfreemap.org` | `/map`, admin pin editor |
| ZIP code to map position | `api.zippopotam.us` | `/map`, only when someone types a ZIP code |

Businesses that signed up before this had no address field, so they have no pin. One
that is not yet approved can sign up again with the same email and its address is
added. For one that is already approved, add the address in Neon and use "Look up
address again".

#### Menu and pages

Every page shares one menu, built by `apps/web/public/site.js`. On wide screens the
main links sit in the header; under 860 px they move into a panel behind the Menu
button. To add or reorder a link, edit the `LINKS` list at the top of `site.js`.

| Page | Where its words come from |
| --- | --- |
| `/about` | Admin portal, Website, "About page". Empty keeps the text in `about.html`. |
| `/team` | Admin portal, Website, "Team page". With nobody added, the link is left out of the menu. |
| `/faq` | Written in `faq.html`, in three parts: businesses, donors and neighbors. `/questions` and `/for-businesses` redirect to it. |
| `/locations` | A tab per city, listed in `locations.js`. Each tab shows approved partners within 35 miles of the city centre. |

### Links that open the app

The app claims `https://coverdit.org/...` links (the `associatedDomains` entitlement on iOS, an auto-verified intent filter on Android). Each platform checks a file on the domain before honoring that:

| File | Needs | Where the value comes from |
|---|---|---|
| `/.well-known/apple-app-site-association` | `APPLE_TEAM_ID` | Apple Developer account, Membership details |
| `/.well-known/assetlinks.json` | `ANDROID_SHA256_CERT_FINGERPRINTS` | `eas credentials`, Android keystore SHA-256; add Google Play's app signing key fingerprint too, separated by a comma |

Both are public identifiers. Set them under `vars` in `apps/api/wrangler.jsonc` and deploy. While a value is empty its file returns 404, and links to the domain open in the browser as usual.

When a website takes over `coverdit.org`, replace the apex route with routes for the two `/.well-known/` paths, or serve the same files from the site.

If a browser client will call the API, add its origin (for example `https://coverdit.org`) to the Worker's `ALLOWED_ORIGINS`.

## Email and the website reader

Both are off until set up, and sign-ups work the same without them.

### Confirmation email

A business gets a branded email when its sign-up first arrives. `lib/email.ts` picks the service:

- **Cloudflare Email Service** (the `EMAIL` binding in `wrangler.jsonc`). To switch it on:
  1. The Cloudflare account needs the Workers Paid plan. On the free plan Cloudflare only delivers to addresses verified in the account, so real sign-ups would get nothing.
  2. In the dashboard: Compute, Email Service, Email Sending, **Onboard Domain**, choose `coverdit.org`. Cloudflare adds the DNS records itself.
  3. Nothing to deploy: the binding is already there. 3,000 emails a month are included, then $0.35 per 1,000.
- **Resend**. Create the account, verify `coverdit.org` there, then `wrangler secret put RESEND_API_KEY` and `wrangler secret put EMAIL_PROVIDER` with the value `resend`. To go back, set `EMAIL_PROVIDER` to `cloudflare`.

`EMAIL_FROM` sets the sender; it defaults to `Coverdit <hello@coverdit.org>` and must be on the onboarded or verified domain. An admin can switch the email off in the portal under App, "Business onboarding". A failed send is logged as `email_failed` and never fails the sign-up.

### Filling the sign-up form from a website

1. Create an OpenRouter account and key, and add credit.
2. `wrangler secret put OPENROUTER_API_KEY` in `apps/api`.

The forms then show "Fill in my details from it" under the website field. In the portal an admin can switch it off, change the model (default `anthropic/claude-haiku-5.5`) and set how many websites may be read in a day (default 200). One visitor may have 5 read in an hour.

