# UX direction: high-craft transitions

Draft. Timings marked *proposed* are starting points to tune on a real device. Each entry follows the same template as the loading-state library. Components will live in `packages/ui/motion/` unless noted.

Status: `ToggleSquash`, `HoldToConfirm`, `TapPillGlide`, `SkeletonHandoff`, `ButtonProgress` and `CrossfadeIcon` (without the blur) are built in `packages/ui/src/motion/`, with `PressScale`, `RiseIn` and `AmountRoll`, which have no entry here yet. The rest is specification only. An admin can switch all movement off or change its overall speed; settings per entry are not built.

Global rules for every entry:
- Respect reduced motion: when the OS asks for it, swap movement for a fade or an instant change.
- Prefer `transform` and `opacity`, which run on the native thread. Entries that change size (tap pill glide, button to progress, search expand, expand the same element) must animate on the UI thread through scale transforms or Reanimated layout animations, never through React state. Entries that blur (stage the focus, crossfade icons with blur) are *proposed* until measured on a low-end device; fall back to opacity alone if they drop frames.
- Never block input during a transition. The user can always interrupt.
- Configurable by admins. Every timing, distance and on/off choice in this library is a default. An admin or superadmin can change a value or switch an entry off without an app release, so components read these from settings and never from constants. The admin roles and the settings store are not built yet.

---

## Toggle squash
- **Purpose:** a switch that feels physical when it flips.
- **When to use:** binary settings and on/off controls. Not for multi-option choices.
- **Behavior:** the thumb stretches horizontally as it travels, then squashes back on landing. Stretch and squash are opposite in direction to the travel. *Proposed:* 180ms, spring with slight overshoot.
- **States:** on, off, disabled (no squash), pressed (thumb widens before the flip).
- **Component:** `ToggleSquash`
- **Anti-patterns:** squash on every tap of a list row; overshoot so large the thumb leaves the track.
- **Accessibility:** keep the switch role and state announcement. Reduced motion: instant flip.
- **Acceptance:** the flip completes in one frame of visual weight, with no jank at 120Hz.

## Hold to confirm
- **Purpose:** guard destructive or irreversible actions without a modal.
- **When to use:** delete, cancel subscription, leave a shared group. Not for ordinary saves.
- **Behavior:** a fill sweeps across the button while the finger is down. Releasing early resets the fill smoothly. Completion fires once the fill is full. *Proposed:* 900ms hold.
- **States:** idle, holding (progress fill), released early (reverse fill), confirmed (success state briefly).
- **Component:** `HoldToConfirm`
- **Anti-patterns:** a hold on low-stakes actions; no visual feedback until completion.
- **Accessibility:** provide a single-tap alternative via an accessibility action. Announce "Hold to confirm" as the hint.
- **Acceptance:** an accidental tap never triggers the action.

## Magnetic button
- **Purpose:** a small pull toward the pointer or thumb, so targets feel alive.
- **When to use:** primary CTAs on web and large tablet layouts. On phones, use only where the press has a clear target.
- **Behavior:** within a radius, the button shifts slightly toward the pointer. The shift eases back when the pointer leaves. *Proposed:* 24px max offset, 200ms ease-out.
- **States:** rest, attracted, pressed.
- **Component:** `MagneticButton`
- **Anti-patterns:** pulling buttons out of their layout; applying it to dense lists.
- **Accessibility:** no effect on hit area. Reduced motion: disabled.
- **Acceptance:** the hit target never moves away from where the user tapped.

## Tap pill glide
- **Purpose:** a single indicator that slides between tabs or segments, rather than each item highlighting on its own.
- **When to use:** tab bars, segmented controls, filter rows.
- **Behavior:** the pill animates its position and width to the new item. Its ends stretch slightly during the move so it reads as one shape. *Proposed:* 260ms spring.
- **States:** idle, gliding, settled.
- **Component:** `TapPillGlide`
- **Anti-patterns:** a pill that jumps; a glide that races past intermediate items on long rows.
- **Accessibility:** the selected state is conveyed in the accessibility tree, not only by the pill's position.
- **Acceptance:** rapid taps retarget the glide without a stutter.

## Skeleton handoff
- **Purpose:** the skeleton becomes the real content in place, without a flash or a jump.
- **When to use:** any list or card that loads from the network. Pairs with reserved space.
- **Behavior:** skeleton shapes match the real layout. When data arrives, each shape crossfades into its content, staggered top to bottom. *Proposed:* 200ms fade, 30ms stagger.
- **States:** skeleton, partial (some rows resolved), resolved, error (skeleton removed, error shown in place).
- **Component:** `SkeletonHandoff`
- **Anti-patterns:** skeletons that don't match the final layout; a hard swap.
- **Accessibility:** the loading state is announced once. Do not announce each row.
- **Acceptance:** no visible layout change between skeleton and content.

## Button to progress
- **Purpose:** a button becomes a progress indicator while an action runs, then settles to its result.
- **When to use:** submit, pay, upload. Any action that takes more than about 300ms.
- **Behavior:** the label fades out, the shape narrows into a circle or bar, and it fills with real progress when available. On success it morphs to a check, then back to the label. *Proposed:* 300ms morph.
- **States:** idle, submitting (indeterminate or determinate), success, error (returns to idle with an inline message).
- **Component:** `ButtonProgress`
- **Anti-patterns:** a fake progress bar that doesn't reflect the real request; keeping the button locked after an error.
- **Accessibility:** the status is announced when it changes. The button stays focusable while busy.
- **Acceptance:** the button's width never jumps by more than the morph allows.

## Origin-aware menu
- **Purpose:** a menu opens from the control that triggered it, so the user keeps their place.
- **When to use:** contextual menus, overflow actions, option pickers.
- **Behavior:** the menu's transform origin is the trigger's position. It scales and fades from there on open, and reverses on close. *Proposed:* 220ms ease-out.
- **States:** closed, opening, open, closing.
- **Component:** `OriginMenu`
- **Anti-patterns:** a menu that appears from the screen center when opened from a corner; menus that cover the trigger.
- **Accessibility:** focus moves into the menu on open and returns to the trigger on close. Escape closes it.
- **Acceptance:** the menu never clips off-screen. It flips to the opposite side when there isn't room.

## Search expand
- **Purpose:** a search icon grows into a full field in place, without a new screen.
- **When to use:** headers and toolbars where search is occasional.
- **Behavior:** the icon's container widens and the field fades in. Collapsing reverses it. Keyboard opens in step with the expansion. *Proposed:* 240ms.
- **States:** collapsed, expanding, expanded with empty query, expanded with results, collapsing.
- **Component:** `SearchExpand`
- **Anti-patterns:** a search that covers the whole header without a way back; keyboard opening before the field is visible.
- **Accessibility:** the collapsed control keeps its "Search" label. Focus moves to the field on expand.
- **Acceptance:** collapsing with a query preserves the query until the user clears it.

## Velocity tilt
- **Purpose:** a card tilts in the direction and speed of a drag, which makes the motion feel physical.
- **When to use:** swipeable cards, drag-to-reorder items, draggable previews.
- **Behavior:** tilt angle follows drag velocity, capped at a small angle. On release, the tilt springs back. *Proposed:* max 8 degrees, spring back on release.
- **States:** rest, dragging, releasing, settled.
- **Component:** `VelocityTilt`
- **Anti-patterns:** a tilt that exceeds the cap; tilt on content that must stay readable at an angle.
- **Accessibility:** no tilt when reduced motion is on. The drag gesture has a non-drag alternative.
- **Acceptance:** tilt eases to zero on release, even when the gesture ends abruptly.

## Liquid heart
- **Purpose:** a like action with a short, fluid fill, so the reward is felt.
- **When to use:** like, favorite, save. Use one shape language across the app.
- **Behavior:** on tap, the heart fills from the bottom with a wave that settles. The count updates optimistically. Unlike reverses the fill. *Proposed:* 400ms fill, 200ms settle.
- **States:** empty, filling, filled, unfilling, pending (request in flight, with optimistic state shown).
- **Component:** `LiquidHeart`
- **Anti-patterns:** an animation that plays before the optimistic state commits; a like that flickers if the request fails.
- **Accessibility:** the toggle state is announced ("Liked" or "Not liked"). Reduced motion: instant fill.
- **Acceptance:** rapid double taps end in the correct state, with no stuck animation.

## Pulse to confirm
- **Purpose:** a single pulse on a control confirms a tap landed, without a full animation.
- **When to use:** add to cart, save, send. Pairs with optimistic UI.
- **Behavior:** the control scales up slightly and back, or a ring expands once and fades. *Proposed:* 1.04 scale, 180ms total.
- **States:** rest, pulsing, settled.
- **Component:** `PulseConfirm`
- **Anti-patterns:** pulsing on every tap of a frequently used control; pulsing as a substitute for showing a result.
- **Accessibility:** the confirmation is also announced to screen readers. Reduced motion: color change only.
- **Acceptance:** a pulse never plays twice for one tap, even on a double tap.

## Stage the focus
- **Purpose:** when one element matters most, the rest of the screen steps back so the user's attention lands on it.
- **When to use:** a newly created item, a selected card, the step in a flow that needs input now. Not for constant emphasis.
- **Behavior:** the focused element rises slightly and gains shadow. Surrounding content dims or blurs by a small amount. *Proposed:* 12% dim, 240ms.
- **States:** neutral, staged, returned.
- **Component:** `StageFocus`
- **Anti-patterns:** staging more than one element at once; dimming text users must still read.
- **Accessibility:** dimmed content keeps at least 4.5:1 contrast for text. Focus order follows the staged element.
- **Acceptance:** the staged element is always the first thing the eye lands on.

## Expand the same element
- **Purpose:** a card becomes its detail view by growing from its own position, so the user sees where the content came from.
- **When to use:** list to detail, thumbnail to full view. Pairs with shared element transitions.
- **Behavior:** the element's bounds animate from its origin rect to the full-screen rect. Content inside crossfades between the two layouts. *Proposed:* 320ms, ease-in-out.
- **States:** collapsed, expanding, expanded, collapsing.
- **Component:** `ExpandElement`
- **Anti-patterns:** a card that snaps to the new screen; content that reflows during the expansion.
- **Accessibility:** focus moves to the expanded content. Collapsing returns focus to the origin element.
- **Acceptance:** the collapse follows the same path as the expansion, in reverse.

## Crossfade icons with blur
- **Purpose:** an icon swaps to another without a hard cut, with a brief blur to hide the change.
- **When to use:** play to pause, menu to close, favorite to unfavorite. Any icon state change.
- **Behavior:** the old icon fades and blurs out while the new icon fades and sharpens in, overlapping by a few frames. *Proposed:* 160ms total, blur up to 4px.
- **States:** icon A, transitioning, icon B.
- **Component:** `CrossfadeIcon`
- **Anti-patterns:** blur on icons used as static labels; a crossfade that leaves both icons visible for long.
- **Accessibility:** the accessible label updates immediately to the new state, not after the fade. Reduced motion: instant swap.
- **Acceptance:** rapid toggling never leaves two icons visible at once.

## Rubber band past the edge
- **Purpose:** when a user drags past the end of a list or a bounded area, the content stretches and springs back, which signals the limit without a hard stop.
- **When to use:** scroll containers, sliders, carousels, pull-to-refresh.
- **Behavior:** resistance increases with distance past the edge, so the content moves less the further it's pulled. On release, it springs back to the edge. *Proposed:* resistance factor 0.55, spring back 300ms.
- **States:** within bounds, overscrolling, releasing, settled.
- **Component:** `RubberBand`
- **Anti-patterns:** rubber banding in the middle of content; a spring-back that overshoots visibly.
- **Accessibility:** no change to the scroll target. Reduced motion: clamp at the edge.
- **Acceptance:** the content never ends up stranded past the edge after release.

---

## Principles (not components)

These come from interaction research, so they guide design choices rather than becoming one component each. They belong in a separate `docs/ux/principles.md` (not written yet), and each one should point to the entries that apply it.

- **Fitts's Law:** the time to reach a target depends on its distance and size. Make primary actions large and near where the thumb or pointer rests. Apply in: magnetic button, thumb-zone layout rules (not written yet), and hit target sizes.
- **Hick's Law:** decision time grows with the number of choices. Limit options on screen and group the rest. Apply in: origin-aware menu, tab bar length, and search expand.
- **Doherty Threshold:** productivity rises when the system responds within about 400ms, so feedback must arrive inside that window. Apply in: button to progress, pulse to confirm, optimistic UI, and the skeleton handoff. If a request will take longer, show progress.

---

## Open questions
- "Botton to progress" is read here as "Button to progress." Confirm.
- Timings are proposals. Tune them after a device test.
- Magnetic button targets web and large tablets. The app has no web build today. Confirm whether to keep it or defer it.
- The three laws are principles, not components. Confirm you want them in a separate principles file.
