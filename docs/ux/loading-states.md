# UX direction: loading states

Draft. Timings marked *proposed* are starting points to tune on a real device. Components will live in `packages/ui/loading/` unless noted. Every entry follows the template used in `transitions.md`.

Status: specification only. Nothing here is built. `packages/ui` does not exist yet. Blur-up images, no white flash, and leave and get notified also need libraries the app does not have yet: `expo-image`, `expo-splash-screen`, and `expo-notifications`.

Global rules:
- Nothing should flash. If a result arrives in under about 150ms, show nothing extra.
- Reserve space before content arrives, so nothing shifts when it lands.
- Show progress only when it is real. A fake progress bar is worse than none.
- Respect reduced motion: swap movement for a fade or an instant change.
- Configurable by admins. Every timing, threshold and on/off choice in this library is a default. An admin or superadmin can change a value or switch an entry off without an app release, so components read these from settings and never from constants. The admin roles and the settings store are not built yet.

---

## Prefetch on hover
- **Purpose:** start loading a destination before the user commits to it.
- **When to use:** web and large-screen layouts, where hover exists. On phones, prefetch on press-in or when a row enters the viewport.
- **Behavior:** after a short dwell (*proposed:* 80ms), request the next screen's data and cache it. Cancel if the pointer leaves before the dwell ends.
- **States:** idle, prefetching, ready, stale.
- **Component:** `PrefetchOnHover`
- **Anti-patterns:** prefetching on every hover across a long list; prefetching data the user is unlikely to need.
- **Accessibility:** prefetching must not change focus or announce anything.
- **Acceptance:** the destination opens with content already present on a warm cache.

## Optimistic UI
- **Purpose:** show the result of an action immediately, then reconcile with the server.
- **When to use:** low-risk, reversible actions such as like, save, and reorder. Not for payments or anything irreversible.
- **Behavior:** apply the change locally at once. If the request succeeds, keep it. If it fails, roll back and show a brief inline message.
- **States:** applied (pending), confirmed, rolled back.
- **Component:** `useOptimisticAction` hook in `packages/ui/loading/useOptimisticAction.ts`. It can build on React's `useOptimistic`, available now that the app is on React 19.
- **Anti-patterns:** optimistic changes with no rollback path; rolling back silently.
- **Accessibility:** announce a rollback. Do not announce the optimistic state separately.
- **Acceptance:** a failed request always returns the UI to the server's truth.

## Blur-up images
- **Purpose:** show a small blurred preview immediately, then sharpen to the full image.
- **When to use:** photos and cover images. Not for icons or UI chrome.
- **Behavior:** render a tiny blurred placeholder (*proposed:* 20px wide, base64 or a dominant color), then crossfade to the full image once decoded. *Proposed:* 250ms.
- **States:** placeholder, decoding, sharp, failed (keep the placeholder and show a retry).
- **Component:** `BlurUpImage`
- **Anti-patterns:** a blur that never resolves; placeholders with the wrong aspect ratio.
- **Accessibility:** decorative. Alt text is set on the final image.
- **Acceptance:** the placeholder always matches the final image's aspect ratio.

## Reserved space
- **Purpose:** give every loading element its final dimensions before the content exists.
- **When to use:** every image, card, and list row loaded from the network.
- **Behavior:** containers use known or sensible default dimensions, typically an aspect ratio. Content fills the container when it arrives.
- **States:** reserved (empty), filled.
- **Component:** `ReservedSpace`
- **Anti-patterns:** containers that collapse to zero height while loading; sizes that change on arrival.
- **Accessibility:** no change. Do not add hidden text just to fill space.
- **Acceptance:** measured layout shift is zero when content arrives.

## No white flash
- **Purpose:** prevent a white or unstyled frame between screens and on launch.
- **When to use:** app start, screen transitions, and dark mode.
- **Behavior:** set the root background to the theme color before the first render. Keep the splash screen until the theme and first screen are ready.
- **States:** launch (theme color), first paint, settled.
- **Component:** root layout setup in `apps/mobile/app/_layout.tsx` (not implemented yet; the layout sets no background and does not hold the splash screen)
- **Anti-patterns:** a hard-coded white background in dark mode; a splash that hides too long.
- **Accessibility:** none beyond contrast of the theme colors.
- **Acceptance:** no frame of the wrong theme color appears in dark mode on cold launch.

## Streaming results
- **Purpose:** show partial results as they arrive, rather than waiting for the full set.
- **When to use:** search, AI responses, and long lists fetched in pages.
- **Behavior:** render each chunk as it arrives. Mark the list as "still loading" until the stream ends.
- **States:** empty, streaming, partial, complete, failed mid-stream (keep partial results, show retry for the rest).
- **Component:** `StreamedList`
- **Anti-patterns:** streaming with no sign that more is coming; losing partial results on error.
- **Accessibility:** announce the count once when the stream completes, not on each chunk.
- **Acceptance:** the first result appears before the stream finishes.

## Honest progress
- **Purpose:** show progress that reflects the real work, and say so when the length is unknown.
- **When to use:** uploads, syncs, and multi-step jobs.
- **Behavior:** use a determinate bar when the total is known. Use an indeterminate indicator with a label when it isn't. Never move the bar ahead of the real progress.
- **States:** unknown total, determinate, complete, failed.
- **Component:** `HonestProgress`
- **Anti-patterns:** a bar that reaches 100% before the work is done; a bar that jumps back.
- **Accessibility:** expose the value to assistive tech, or the label when indeterminate.
- **Acceptance:** the bar's value never decreases during a single operation.

## Preload
- **Purpose:** load the next likely resource before the user needs it.
- **When to use:** the next step in a flow, the first image of the next carousel item, and the fonts for the next screen.
- **Behavior:** load at idle time or when the user is near the trigger. Keep the cache bounded.
- **States:** pending, ready, evicted.
- **Component:** `usePreload` in `packages/ui/loading/usePreload.ts`
- **Anti-patterns:** preloading large media on cellular without checking; preloading everything at launch.
- **Accessibility:** none.
- **Acceptance:** preloaded items show with no loading state when reached.

## Retry countdown
- **Purpose:** after a failure, tell the user when the app will retry, and let them retry sooner.
- **When to use:** network errors and rate limits. Not for validation errors, which need a fix, not a retry.
- **Behavior:** show "Retrying in N seconds" with a Retry now button. Back off between attempts (*proposed:* 2s, 4s, 8s, then stop). After the last attempt, show a clear error.
- **States:** failed (countdown), retrying, succeeded, exhausted.
- **Component:** `RetryCountdown`
- **Anti-patterns:** endless retries; a countdown that doesn't match the actual retry time.
- **Accessibility:** announce the first failure. Update the countdown in the label at a slow rate, not every second.
- **Acceptance:** the countdown reaches zero exactly when the retry fires.

## Leave and get notified
- **Purpose:** let the user leave during a long task and tell them when it finishes.
- **When to use:** exports, uploads, and jobs longer than about 30 seconds.
- **Behavior:** the task continues on the server. The app offers "We'll let you know" and sends a push or in-app notice when the job completes or fails.
- **States:** running, backgrounded (notification pending), complete, failed.
- **Component:** `LeaveAndNotify`, plus server-side job status and Expo push notifications.
- **Anti-patterns:** tasks that stop when the app leaves the foreground; notifications with no way to see the result.
- **Accessibility:** the notification text stands alone without the app open.
- **Acceptance:** closing the app mid-job still produces exactly one completion notification.

---

## Open questions
- Confirm the blur-up placeholder format: base64 or dominant color.
- Confirm which network errors count as retryable.
- Prefetch on hover targets web and large screens. The app has no web build today. Confirm whether to keep the hover form or only the press-in form.
