# Capability checklist

A prompt for the audit, grouped by what the user experiences. For each row, ask whether any built or planned feature needs it.

Package names are the usual choice at the time of writing. Confirm each against the docs for the installed Expo SDK before recommending it, and install with `pnpm exec expo install` so versions match.

Only libraries with native code belong here. A JavaScript-only library can be added over the air at any time, so it is not an audit concern; check a library's install instructions if unsure.

"Cost" means what the capability adds beyond code: **prompt** (a permission dialog), **config** (a key, scheme, entitlement or account), **declare** (something to state to Apple or Google), or **none**.

## Feel and polish (usually "add now, cheap")

| Capability | Typical package | Signals that it is needed | Cost |
|---|---|---|---|
| Animations on the UI thread | `react-native-reanimated`, plus `react-native-worklets` as a separate install from Reanimated 4 | Any motion spec; springs, shared element transitions, layout animations | none |
| Gestures | `react-native-gesture-handler` | Drag, swipe, hold-to-confirm, pull-to-refresh | none |
| Keyboard-synced motion | `react-native-keyboard-controller` | Fields that move or expand in step with the keyboard | none |
| Haptics | `expo-haptics` | Confirmations, toggles, destructive actions | none |
| Fast images with placeholders | `expo-image` | Photos, covers, blur-up loading | none |
| Blur effects | `expo-blur` | Dimmed or frosted backgrounds | none |
| Splash screen control | `expo-splash-screen` | Avoiding a white flash at launch | none |
| System UI colors | `expo-system-ui` | Dark mode on Android | none |
| Custom fonts | `expo-font` | Brand typography | none |
| Vector graphics | `react-native-svg` | Icons, charts, illustrations | none |
| Status bar, safe areas, screens | `expo-status-bar`, `react-native-safe-area-context`, `react-native-screens` | Every app | none |

## Accounts and security

| Capability | Typical package | Signals that it is needed | Cost |
|---|---|---|---|
| Sign in with Apple | `expo-apple-authentication` | Any third-party sign-in on iOS | config, declare |
| Google sign-in | `@react-native-google-signin/google-signin` | "Continue with Google" | config |
| Browser-based sign-in | `expo-web-browser`, `expo-auth-session` | Other OAuth providers, magic links | config |
| Secure token storage | `expo-secure-store` | Any sign-in; session tokens must not sit in plain storage | none, if the plugin's Face ID text is switched off |
| Face ID, Touch ID, fingerprint | `expo-local-authentication` | App lock, confirming payments | prompt (iOS Face ID text) |
| Cryptography | `expo-crypto` | Nonces for Apple and Google sign-in, hashing | none |

## Reaching the user

| Capability | Typical package | Signals that it is needed | Cost |
|---|---|---|---|
| Push notifications | `expo-notifications` | "We'll let you know", reminders, messages | prompt, config (push key, FCM), declare |
| Deep links and universal links | `expo-linking`, plus `associatedDomains` on iOS and intent filters on Android | Links from email, sharing, sign-in callbacks, marketing | config (domain files hosted on the website) |
| In-app review prompt | `expo-store-review` | Asking for ratings | none |
| Share sheet | `expo-sharing` | Sharing content out of the app | none |
| Clipboard | `expo-clipboard` | Copy code, copy link | none |

## Location and maps

| Capability | Typical package | Signals that it is needed | Cost |
|---|---|---|---|
| Foreground location | `expo-location` | "Near me", distance, address autofill | prompt, declare |
| Background location | `expo-location` with background mode, `expo-task-manager` | Tracking while the app is closed, geofencing | prompt, declare, strict review on both stores |
| Maps | `react-native-maps` | Showing places on a map | config (Google Maps key on Android) |

## Media and files

| Capability | Typical package | Signals that it is needed | Cost |
|---|---|---|---|
| Camera | `expo-camera` | Taking photos, scanning codes or documents | prompt, declare |
| Photo picker | `expo-image-picker` | Profile photos, uploads | prompt on some paths, declare |
| Saving to the photo library | `expo-media-library` | "Save image" | prompt, declare |
| Document picker | `expo-document-picker` | Uploading PDFs or files | none |
| File storage | `expo-file-system` | Downloads, caches, exports | none |
| Audio and video | `expo-audio`, `expo-video` | Playback or recording | prompt for microphone |

## Payments

| Capability | Typical package | Signals that it is needed | Cost |
|---|---|---|---|
| Card payments, Apple Pay, Google Pay | `@stripe/stripe-react-native` | Paying for physical goods or services in the app | config (merchant ID), declare |
| In-app purchases and subscriptions | `react-native-iap` or RevenueCat's `react-native-purchases` | Selling digital content, features or subscriptions | config (store products), declare |

Which of the two applies depends on what is sold. Treat it as an open question until someone confirms it.

## Data and background work

| Capability | Typical package | Signals that it is needed | Cost |
|---|---|---|---|
| Key-value storage | `@react-native-async-storage/async-storage` or `react-native-mmkv` | Preferences, cached responses, offline drafts | none |
| Local database | `expo-sqlite` | Offline-first data, large local datasets | none |
| Network status | `expo-network` or `@react-native-community/netinfo` | Offline banners, retry logic, cellular checks | none |
| Background tasks | `expo-background-task`, `expo-task-manager` | Syncing or refreshing while closed | declare (background modes) |
| Device and app info | `expo-device`, `expo-application`, `expo-constants` | Support diagnostics, version display | none |
| Language and region | `expo-localization` | Translations, currency and date formats | none |

## Privacy-sensitive (almost always "wait for the feature")

| Capability | Typical package | Signals that it is needed | Cost |
|---|---|---|---|
| Tracking permission | `expo-tracking-transparency` | Ad attribution, cross-app analytics | prompt, declare |
| Contacts | `expo-contacts` | Invite friends, find people you know | prompt, declare, review scrutiny |
| Calendar | `expo-calendar` | Adding events | prompt, declare |
| Motion and sensors | `expo-sensors` | Step counts, shake gestures | prompt on some sensors |
| Bluetooth, NFC, HealthKit | various | Hardware or health features | prompt, declare, entitlements |

## Build configuration (no user-visible effect)

| Capability | Typical package | Signals that it is needed |
|---|---|---|
| OTA updates | `expo-updates` | Shipping JavaScript without a store release |
| Development client | `expo-dev-client` | Any native module outside Expo Go |
| Native build settings | `expo-build-properties` | A library that needs a minimum OS version or static frameworks |
| Crash and error reporting | `@sentry/react-native` | Production monitoring; needs org and project config for source maps |

## Platform extensions (large efforts, plan separately)

Home screen widgets, Live Activities, App Clips and Instant Apps, Siri and Shortcuts, Apple Watch and Wear OS apps, and share extensions. Each needs its own native target, which goes beyond adding a module. Mention them only if a feature calls for one.
