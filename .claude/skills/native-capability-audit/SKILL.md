---
name: native-capability-audit
description: Audit the Coverdit mobile app's features against the native capabilities compiled into its binary, and recommend what to add, configure or remove before the next store build. Use this whenever someone asks what native modules, permissions, entitlements or SDKs the app needs, whether a planned feature can ship as an over-the-air update or needs a new build, what to "bake in" before App Store or Play Store submission, or whether the app is ready to submit. Also use it before any production build, and after a feature spec is added or changed under docs/.
---

# Native capability audit

## Why this exists

Coverdit ships JavaScript changes over the air, but an OTA update cannot add native code. A native module, permission, entitlement or config plugin only reaches users through a new store binary, which means a review cycle and waiting for people to update. So a capability missed before a build costs weeks, not minutes.

The opposite mistake is also real. Every native capability has a price: binary size, a permission prompt that scares users, extra questions in App Review and Google Play's data safety form, and rejections for declaring permissions the app does not visibly use. "Add everything just in case" is not the goal.

The audit's job is to find the capabilities the product will need soon, separate the cheap ones from the costly ones, and say which belong in the next build. It also catches the reverse: capabilities already compiled in that nothing uses.

## How to run it

### 1. Read what is already in the binary

From `apps/mobile`:

- `package.json`: every dependency with native code.
- `app.json` and `app.config.ts`: plugins, permissions, entitlements, URL schemes, `runtimeVersion`.
- Run `pnpm exec expo config --type introspect`. This is the view that matters: it shows the Info.plist keys, entitlements and Android manifest after every plugin has run, plus `_internal.autolinkedModules`, the full list of native modules that will be compiled in. `--type public` hides most of this.

In that output, look for three things the source files will not show you:

- **Values that resolved to `undefined`, and plugin warnings.** These are capabilities that are installed but not working, such as an update URL that is missing because `eas init` has not been run, or a plugin skipped because its environment variable is unset.
- **Permission text and permissions that plugins added on their own.** A plugin can write generic placeholder strings ("Allow $(PRODUCT_NAME) to…") for permissions the app never requests, and the Android template adds permissions no feature uses. Both draw review questions.
- **Modules linked through another package.** Some native modules arrive as dependencies of `expo` or the router. They are already in the binary, but pnpm will not let app code import them until they are listed as direct dependencies. Adding them later is a JavaScript-only change as long as the version stays the same.

### 2. Read what the product needs

Collect features from everywhere they are described, built or implied:

- Screens and code under `apps/mobile/app/`.
- Specs under `docs/`, especially `docs/ux/`. A spec that names push notifications or a blurred image placeholder is a capability requirement even if no code exists yet.
- `packages/shared` schemas and `apps/api/src/routes`. The API reveals product intent: a Stripe webhook means payments, a `users` table means accounts.
- `CLAUDE.md`, `README.md`, and anything the person tells you about the roadmap.

The roadmap for the next two or three releases matters more than anything in the repo, so ask for it if it is not written down. If nobody can answer, carry on from the repo's evidence, say so at the top of the report, and mark every recommendation that depends on the roadmap as provisional.

Also note which installed capabilities no screen uses. That is a finding in its own right.

Coverdit's user experience is meant to be configurable by an admin or superadmin without an app release (see the rule in `CLAUDE.md`). This changes the audit in one way: an admin can only switch on what the binary already contains. So treat every experience an admin could enable remotely as a feature that may be live, and make sure its native capability is in the build, even if it ships switched off. A capability that is compiled in for this reason is not "unused"; record it as "in the binary, behind an admin setting".

### 3. Map features to capabilities

For each feature, ask: does this need anything that is not JavaScript? Use `references/capabilities.md` as a checklist so that common needs are not overlooked. It is a prompt for your thinking, not a list to recommend wholesale.

Package names, versions and plugin options change between Expo SDK releases, so do not rely on memory:

- For which packages exist and which version the SDK expects, read `apps/mobile/node_modules/expo/bundledNativeModules.json`. It is local and authoritative.
- For plugin options and setup steps, check the Expo documentation for the installed SDK version.
- Recommend installing with `pnpm exec expo install <package>` so versions match the SDK.

### 4. Classify each capability

Put every capability in exactly one group:

- **In the binary, in use**: installed, configured, and a screen uses it.
- **In the binary, not configured**: installed, but missing a key, scheme, entitlement, project link or permission text.
- **In the binary, unused**: compiled in, but no screen uses it. If it declares a permission, this is a rejection risk; the choice is to ship the feature in the same build or take the module out until the feature exists.
- **Add now, needed**: a feature that is built, or planned for the next release, cannot work without it.
- **Add now, cheap**: likely to be wanted, and linking it changes nothing the user or the stores see.
- **Wait for the feature**: add it in the same build as the feature that uses it.
- **Not needed**: considered and ruled out.

The test that separates "add now" from "wait" is what merely compiling the module in changes, before any code calls it:

- If linking it adds a permission to the manifest, a usage string, an entitlement, or something to declare in the privacy label or data safety form, it waits for its feature, so that the declaration is justified by something visible.
- If linking it changes none of those, and the cost only appears when the app later asks for permission, it can go in now. Push notifications are the usual example: the prompt appears only when requested, though the push entitlement and server keys still need setting up.
- A feature that exists only in a draft spec counts as "needed" when it is planned for the next release or two. If the roadmap is unknown, say which way you leaned and why.

### 5. Check store policy

Some capabilities trigger rules that block submission. Check each against the feature list. The guideline numbers are given so the current wording can be looked up; if you cannot check online, say the rule was not re-verified.

- **Third-party sign-in** (Apple 4.8): offering Google or another third-party login requires also offering a login option that limits data collection to name and email and lets people hide their email. Sign in with Apple satisfies this.
- **Account deletion** (Apple 5.1.1(v), Google Play user data policy): if accounts can be created, the app needs deletion from inside the app, and Google Play also wants a web link for requesting deletion.
- **Payments** (Apple 3.1.1 and 3.1.3, Google Play payments policy): digital goods and subscriptions must use the stores' in-app purchase systems in most regions; Stripe is for physical goods and real-world services. If what Coverdit sells is unclear, make it an open question, because it decides which SDK belongs in the binary.
- **Permissions without a visible use** (Apple 5.1.1 and 5.1.5, Google Play permissions policy): every declared permission needs a feature a reviewer can find, and text that states the specific reason.
- **Background location**: needs a visible feature that justifies it, plus a separate declaration on Google Play.
- **Tracking across apps**: needs the App Tracking Transparency prompt.
- **Privacy declarations**: Apple's privacy labels and Google's data safety form must match what the binary's SDKs collect. List the SDKs that collect data.
- **Encryption export compliance**: setting `ios.config.usesNonExemptEncryption` avoids a manual question on every upload.

### 6. Report

Use the structure below. Lead with what to do, because the reader is deciding what goes in the next build.

Do not install packages or edit config as part of the audit. It is a recommendation. If the person then asks for the changes, make them. `app.json` uses the `appVersion` runtime policy, so once any binary has been handed to testers or the stores, a native change needs `version` bumped and a new build before further OTA updates. Before that first binary exists, no bump is needed.

## Report structure

```markdown
# Native capability audit: <date>

Expo SDK <version>, app version <version>. Based on <what you read and ran, and whether anyone described the roadmap>.

## Recommendation
<Two to four sentences: what to add, configure or remove before the next build, and the one or two decisions that need a person.>

## Add before the next build
| Capability | Package | Needed for | Cost |
|---|---|---|---|
<Both "add now" groups, needed ones first. "Cost" is what it adds: a permission prompt, a config value, a store declaration, or "none".>

## Wait for the feature
| Capability | Add it together with | Why wait |
|---|---|---|

## Already in the binary
| Capability | Status |
|---|---|
<"In use", "Behind an admin setting", "Unused", or what is missing from its configuration.>

## Store policy flags
<Only the rules that apply, each with what triggers it and what to do.>

## Submission readiness
<Blockers that are not capabilities: missing icon or splash assets, placeholder permission text, leftover template permissions, too little functionality to pass review. Write "Not assessed" if the question was only about capabilities.>

## Open questions
<Product decisions that change the answer, phrased so they can be answered in a sentence.>

## Not needed
<Only items someone might reasonably expect to see added, one line each with the reason. Do not list the whole checklist.>
```

Keep the report to what was found. If a section has nothing in it, write "None" and move on.
