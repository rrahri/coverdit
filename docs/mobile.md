# The mobile app

How to get the first version onto phones, and how to change it after that.

## Set up once, in this order

1. **Link the app to Expo.** In `apps/mobile`, run `npx eas-cli@latest init`, choose the account that will own the app, and commit the change it makes to `app.json`. Until then no over-the-air update can be published.
2. **Apple Developer account** (paid membership, in the nonprofit's name).
   - App ID `com.coverdit.app` with Sign in with Apple, Apple Pay, Push Notifications and Associated Domains.
   - Merchant ID `merchant.com.coverdit.app`. Then in the Stripe Dashboard, under Apple Pay, create a certificate for that merchant ID. Apple Pay does not work without it.
   - Put the Team ID in `APPLE_TEAM_ID` in `apps/api/wrangler.jsonc`, so links to coverdit.org open the app.
3. **Google Cloud**, for Google sign-in and Android maps.
   - OAuth client IDs for iOS, Android and Web. The web and iOS ones go in `GOOGLE_WEB_CLIENT_ID` and `GOOGLE_IOS_CLIENT_ID` in `apps/api/wrangler.jsonc`.
   - A Maps SDK for Android key. iPhones use Apple Maps, which needs no key.
4. **EAS environment variables**, in the `development`, `preview` and `production` environments. Give them "plain text" or "sensitive" visibility, not "secret": updates are built outside Expo's servers and cannot read secret ones.
   - `GOOGLE_IOS_URL_SCHEME`, `GOOGLE_MAPS_ANDROID_API_KEY`
   - `EXPO_PUBLIC_SENTRY_DSN`, optional
   - Crash reports are easier to read when Sentry has the build's symbol files. That upload is switched off in `eas.json` (`SENTRY_DISABLE_AUTO_UPLOAD`), because the build fails without a Sentry account. To switch it on, add `SENTRY_ORG`, `SENTRY_PROJECT` and `SENTRY_AUTH_TOKEN` here and remove that line from `eas.json`.
5. **Stripe.**
   - `STRIPE_PUBLISHABLE_KEY` in `apps/api/wrangler.jsonc`, the same kind (test or live) as the Worker's `STRIPE_SECRET_KEY`. If they differ, the API keeps giving switched off.
   - The webhook at `https://api.coverdit.org/webhooks/stripe` must send `payment_intent.succeeded` and `charge.refunded`.
6. **Build.** The very first iPhone build is run once on a computer, because Apple asks for a sign-in and a code: in `apps/mobile`, `npx eas-cli@latest build --platform ios --profile production`. Sign in with the Apple ID, choose the team, and let it create the certificate and profile. Expo keeps them, so later builds run from GitHub: Actions, Mobile, Run workflow, action `build`.
7. **TestFlight.** Also once on a computer: `npx eas-cli@latest submit --platform ios --latest`. Let it create the App Store Connect API key and the app's record. Then put the app's Apple ID (the number it prints, also under App Information in App Store Connect) in `eas.json` as `submit.production.ios.ascAppId`. After that, tick `testflight` when running the `build` action with platform `ios` and profile `production`, and the finished build is uploaded on its own.

Anything not set up yet is simply hidden: no Google button, a list in place of the Android map, "Giving opens soon".

## Changing the app later

| Change | How it reaches phones |
|---|---|
| Suggested amounts, limits, giving on or off, the videos on or off, movement | Admin portal, App. Next time the app is opened |
| Screens, wording, pictures, the two videos, any JavaScript | Merge to `main` for testers. Then run Mobile, `update-production`, for everyone |
| A new native module, permission, app icon, splash picture or Expo version | Raise `version` in `app.json`, build, and send to the stores |

An update is downloaded in the background and takes effect the next time the app starts. The You tab shows the version and update a phone is running.

An update only reaches binaries with the same `version`. The Google and Maps variables are part of the binary too: raise `version` and build again after adding or changing one.

## The videos

| File in `apps/mobile/assets/` | Shown | Make it |
|---|---|---|
| `images/splash.png` | While the app opens, once, before the sign-in screen | The logo on its own flat `#FDF8EE` background, which is also the splash screen's colour. The app animates it; there is no logo video. |
| `video/welcome.mp4` | Behind the sign-in screen, looping, silent | Tall (9:16), 5 to 15 seconds, last frame matching the first. The lower half is behind the buttons |
| `images/welcome-poster.jpg` | Before that video starts, or in place of it | The video's first frame |

The ones there now are stand-ins drawn from the Main Street artwork. To use your own, replace the file and keep its name. Use H.264 MP4 with no sound. Everyone downloads these files with the app and with an update that changes them, so aim for under 1 MB for the logo and 5 MB for the other. For example:

```bash
ffmpeg -i original.mov -an -vf "scale=720:-2,format=yuv420p" -c:v libx264 -crf 26 -movflags +faststart welcome.mp4
```

An admin can also point the sign-in screen at a video on the web (admin portal, App). The host must support byte-range requests or iPhones will not play it. If it fails, the built-in one plays.

People who ask their phone for less motion see still pictures in both places.

## Signing in

People can use Apple, Google, or an email and a password (the welcome screen's "Use email and a password").

- Nobody checks that a person owns the email they type, because the API cannot send email yet. So a password is never added to an account that already exists, and if the mailbox's real owner later signs in with Apple or Google, the password and its sessions are removed.
- Five wrong passwords lock that email's password for 15 minutes.
- There is no "forgot my password" yet. It needs email sending. Until then the only fix is to delete the person's row in `user_passwords` and have them sign up again with Apple or Google.
- The app talks to `api.coverdit.org`, which runs `main`. Sign-in fails in a build until the branch with `/auth` is merged and deployed.

## How a gift is paid

1. The app sends the gift and the extra percent to `POST /gifts`. The person must be signed in.
2. The API checks them against the admin's limits, works out the total, and asks Stripe to expect exactly that.
3. The app opens Apple Pay, Google Pay or the card form. The rows on the Apple Pay sheet are the API's numbers, so what is shown is what is charged.
4. Stripe tells the webhook, which marks the gift paid. The app's own "it worked" is never trusted.

A giver chooses "An item" (a place, then something on its wall, then how many) or
"Any amount". For an item the price is the business's, and the API refuses the gift if
that price changed after the giver saw it. An any-amount gift is recorded as money
only and is not tied to a wall.

## Walls, claiming and tickets

Tapping a place under Places opens its wall (`app/wall/[id].tsx`): each item, its
price or "Free", and how many are covered and waiting.

- **Where waiting items come from.** A giver's paid gift puts up one per item bought,
  when Stripe's webhook confirms the money. A business can also put up its own, free to
  the person. Both are rows in `wall_units`.
- **Claiming.** A signed-in person taps "Claim one". One item is held for them and they
  get a ticket with a six-character code (`app/tickets.tsx`, also under You). At the
  counter they show the code; the business types it in under "Your wall" and hands the
  item over. When the hold runs out, or the person gives it back, it is on the wall
  again. Nobody is asked why they need something.
- **The business's side** (`app/manage.tsx`, "Manage your wall" under You): add, change,
  pause and remove items, set how many it has put up itself, and enter a code. It cannot
  remove an item, or take away units, that a giver paid for and that are still waiting;
  it pauses the item and it leaves the wall when the last one is claimed.
- **A photo or video of each item.** Under "Your wall" a business can take a photo, or
  choose a photo or a short video from the phone, for each item. It shows large on the
  wall, so someone who does not read well can see what is offered. Videos are silent
  until the person turns the sound on, and do not start by themselves unless an admin
  switches that on. Recording a video inside the app is not offered, because the app
  does not ask for the microphone. Files live in the private R2 bucket `coverdit-media`
  (binding `MEDIA` in `wrangler.jsonc`) and the API serves them at `/wall/media/…` only
  while the item is on the wall of an approved, unhidden business. Limits, in
  `WallSettingsSchema`: photo 10 MB, video 50 MB and 30 seconds.
- **Who may manage a wall.** An admin names the app accounts, in the admin portal under
  Sign-ups, "Who manages the wall". Nothing is linked by matching emails, because an
  email on a password account is unchecked.
- **Settings** (admin portal, App, "Walls and claiming"): claiming on or off, minutes an
  item is held (60), items one person may hold at once (1), claims per 24 hours (2), and
  the highest price for one item ($100). `maxItems` and `maxOwnStock` are in
  `WallSettingsSchema` with defaults and no box in the portal yet.

Not built: paying the business what givers covered (Stripe bank onboarding), walls on
the website, scanning a code with the camera, a way for an admin to look through or remove item
photos (hide the business, or remove its manager, until there is one), and notifying anyone when a hold is
about to run out. Refunding a gift takes its unclaimed items off the wall; one already
claimed or handed over stays as it is.

## Stripe on iPhone

The Stripe plugin in `app.json` has `"disableSPM": true`. Stripe's newer way of installing itself needs every native module built as a dynamic framework, which the rest of the app is not set up for, and the build stops at "Install pods" without it. Stripe says a future version will drop this option. When upgrading Stripe, try removing it and setting `useFrameworks` to `dynamic` with the `expo-build-properties` plugin, then make a build to check.

## Before the App Store

- **Gifts in the app need Apple's approval.** Apple's guidelines (3.2.1 and 3.2.2) allow collecting charitable donations inside an app only for nonprofits it has approved. Apply as a nonprofit, and if Coverdit passes money to other nonprofits, read what they ask of those too. Giving is off until an admin switches it on. Check the current wording: <https://developer.apple.com/app-store/review/guidelines/>.
- **Deleting an account** removes the person here, but Apple also wants the app to revoke their Sign in with Apple token. That needs a Sign in with Apple key from the developer account and is not built yet.
- A privacy policy page, and its address in both stores, does not exist yet.
- The app icon and splash picture are stand-ins made from the website's icon.
- Camera, photos, notifications and speech are in the binary with no screen using them yet. A reviewer may ask about camera and photos; ship the ticket scanner or take them out before submitting.

## Business sign-up and address suggestions

The app's "Sign up your business" screen (`app/business.tsx`, reached from the welcome
screen and the You tab) sends the same sign-up the website does, to `POST /signups`.
No account is needed. A logo is not asked for in the app yet.

Both the app and the website offer matching addresses while someone types the street
address. Where the answers come from:

- **iPhone app:** Apple's own address lookup on the phone (`expo-location`, in
  `components/AddressField.tsx`), the one Apple Maps uses. No key and no location
  permission. Android asks for location permission before it allows this, so it is
  skipped there.
- **Our API, `GET /address-suggest?q=`** (website, Android, and beside Apple on
  iPhone), in `lib/addressSuggest.ts`:
  - the Census Bureau's address check, once a number and most of a street are typed.
    It is asked as typed and again with the person's own city added;
  - Photon, a free search built on OpenStreetMap, for buildings and for streets by
    their first letters, nearest first. Photon is a shared public service and is
    sometimes down; the others carry on without it.

Cloudflare tells the API roughly which city a request comes from. That is used to put
nearby addresses first and is not stored.

The form always works by typing the whole address. For Apple Maps or Google quality on
the website and Android too, add a paid or keyed service in `lib/addressSuggest.ts`;
the app and the website do not change.

## Business onboarding

- A business signed up in the app by someone who is signed in is linked to that account. It shows under "Your business" as waiting until an admin approves it in the portal. Approving makes that account a manager of the wall, and the audit log records it.
- A sign-up sent signed out, or from the website, is linked to nobody. An admin adds the manager by hand under "Who manages the wall", as before.
- Signing up again with the same email never changes who the sign-up is linked to.
- "Your business" lists the first steps: get approved, add an item, add a photo or video, hand over a first ticket. A group that gives for free is also asked to put some on its wall. The photo step is left out while photos are off. An admin can hide the list in the portal under App, "Business onboarding".
- A business with many locations is treated like one location for now: each location signs up and keeps its own wall.
- A business adds, changes or removes its logo under "Your business", while waiting for approval and afterwards. The picture is cropped square on the phone and kept in the `coverdit-media` bucket. It is public only once the business is approved, and a change after approval shows without another review. An admin can switch this off, set the biggest file (2 MB to start), and remove a logo in the portal.
- Signing up a business is four steps (your business, where and when, about you, finishing touches) with a progress bar, the same on the website. A business can give its website and have the form filled in from it, and is emailed a confirmation; both need setting up, see `docs/deploy.md`.
- Claiming works without an account, in the app and on a wall's web page (`https://coverdit.org/wall/<id>`). An account is offered first. A guest holds one item at a time, for less long, and fewer a day; an admin sets those numbers, or switches guest claiming off, in the portal under App.
- A business needs no account to sign up. When an admin approves it, the address on the sign-up is emailed a one-time code; the person opens the link (or `coverdit.org/invite`, or "I have a sign-in code for my business" on the app's email screen), chooses a password and is signed in with their wall under "Your business". An admin can also invite any address from "Who manages the wall" in the portal, by email or as a code to pass on by phone.
- A ticket shows its code as letters and as a QR code (drawn by the API at `/qr/<code>`). On "Your business", "Scan their code" reads it with the camera; typing the letters still works. An admin can switch scanning off in the portal under App.
- A business can set up its wall as soon as it signs up, before approval: the first email has a link and a one-time code (or, for someone who signed up while signed in, just the link). It can add items, photos and pickup times in the app under "Your business" or in a browser at `coverdit.org/manage`. None of it is public until an admin approves the business. An admin can switch this off in the portal under App.
- Pickup times: a business chooses "Any time we are open" or certain days and times, with different times for each day if it wants. A wall shows them, and a claim made outside them is refused (an admin can switch the refusing off). The times are read in the time zone of the phone or browser that saved them.
- Adding an item takes a photo or short video in the same step, in the app and at `coverdit.org/manage`: take a photo, record a video, or choose one already on the device. A video recorded inside the app has no sound (`components/MediaPicker.tsx` records with the camera muted), so the app never asks for the microphone. On the website a phone's own camera does the recording.
- Notifications: a phone gets them only after its owner taps "Turn on notifications" on the You tab or on "Your business" (`components/NotificationsCard.tsx`, `lib/notifications.ts`); the app never asks when it opens. The phone's address from Expo is kept in `push_tokens` (`PUT` and `DELETE /push/token`) and taken back on sign-out. `lib/push.ts` in the API sends through Expo's push service and never throws. Three are sent, each with an admin switch under App: to a business when an item is claimed or covered, and to a giver when their item is handed over. None says who claimed. iPhones need the Apple push key saved with the Expo project (`eas credentials`); Android needs a Firebase key (`google-services.json` and an FCM key in Expo), which is not set up, so Android phones are told notifications are not available yet. Set the optional `EXPO_ACCESS_TOKEN` secret only if enhanced push security is switched on for the Expo project.
- The app's business sign-up form takes a logo on its last step, as the website's does: a square crop from the phone's photos, sent with the form as base64 and kept within `LOGO_MAX_BYTES`. A picture that is still too large is refused with a message, and the logo can always be added or changed afterwards under "Your business".
- The app has two sides. A neighbor sees Home, Places, Give and You. Someone who works at a business sees Today (hand over tickets), Menu, Times, Money and You once signed in; which one is decided by `persona` on their account, and what they may do there by their role, admin or employee. An admin of Coverdit can let business people use both sides with the "sees only the business side" switch under App. The Money tab shows what neighbors paid for; setting up a payout account waits for Stripe Connect.
- A giver pays the gift, anything extra to help run Coverdit, and a processing fee. The fee is a percent of the first two (1% unless an admin changes it under App), starts switched on, and the giver can take it off unless an admin says otherwise. The API works it out; a copy of the app from before the fee is never charged one.
- Paying a business needs Stripe Connect switched on for Coverdit's Stripe account (Stripe dashboard, Connect, and fill in the platform profile). A business's admin opens Money, taps "Set up payouts" and gives its bank details on Stripe's pages. From then on it is paid what the giver paid for each covered item as it hands that item over. An admin of Coverdit can switch payouts off under App.
