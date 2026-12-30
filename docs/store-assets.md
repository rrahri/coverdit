# App Store screenshots

The six screenshots tell one story, in this order. Only the first three show in search
results, so they carry the most.

| # | Id | Headline | Screen in the app |
|---|---|---|---|
| 1 | `hook` | A meal, already covered. | None: a photograph |
| 2 | `places` | Find places near you | Places tab |
| 3 | `wall` | See what's waiting | A place's wall |
| 4 | `ticket` | Claim it. Pick it up. | Your tickets, after claiming |
| 5 | `give` | Or cover one for a neighbor | Give tab, "An item" |
| 6 | `manage` | Local places, giving back | You, "Manage your wall" |

The words are in `tools/store-screenshots/shots.json`. Change them there and run the
maker again.

## Sizes

Portrait, PNG. Confirm in App Store Connect when uploading, since Apple changes these.

- iPhone, 6.9-inch display: 1320 × 2868. Apple scales this set down for smaller iPhones.
- iPad, 13-inch display: 2064 × 2752. Needed because the app supports iPad.
- App preview video, optional: 886 × 1920 for iPhone, 15 to 30 seconds, footage of the
  app itself. Not made yet.

## Making them

```bash
node tools/store-screenshots/make.mjs
```

This writes `tools/store-screenshots/out/iphone/` and `out/ipad/`, six images each, plus
`out/flow-iphone.png` and `out/flow-ipad.png`, which show the six side by side. The
`out` folder is not committed. The maker needs Playwright (`npm install -g playwright`,
then `npx playwright install chromium`).

Until a real capture exists, a screen is a drawing with a gold "Placeholder" ribbon.
**Never upload an image with that ribbon.** Apple requires screenshots to show the app
as it is.

## Capturing the real screens

1. Start the app with sample content. This is the only way sample content appears; no
   store or update build sets it, and nothing is sent to or read from the API.

   ```bash
   EXPO_PUBLIC_DEMO=1 pnpm mobile:start
   ```

   The sample places and items are in `apps/mobile/lib/demo.ts`. Every place is made
   up. The app starts signed in as a sample person who also manages a wall.
2. In the iPhone simulator (a 6.9-inch model) open each screen in the table and save a
   screenshot (Cmd+S). Set the clock to 9:41 first:

   ```bash
   xcrun simctl status_bar booted override --time "9:41" --batteryState charged --batteryLevel 100
   ```

3. Save each as `tools/store-screenshots/captures/iphone/<id>.png`, for example
   `places.png`. Do the same on a 13-inch iPad simulator into `captures/ipad/`.
4. The first image needs a photograph you have the rights to: `captures/iphone/hook.jpg`
   and `captures/ipad/hook.jpg`. It is cropped to fill the image, so keep the subject
   in the lower two thirds; the headline sits at the top.
5. Run the maker again. Each capture replaces its drawing and loses the ribbon.

## iPad

The app may be turned to any side on an iPad (`UISupportedInterfaceOrientations~ipad`
in `app.json`); on an iPhone it stays upright. This is part of the binary, so it takes
effect with the next build, not an over-the-air update. Screens keep their content in
a centred column (`components/Screen.tsx`). Not yet tried on an iPad.
