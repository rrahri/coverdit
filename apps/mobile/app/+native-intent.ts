// Runs before a link opens a screen. Stripe's return link is handled in _layout.tsx and
// has no screen of its own, so it lands on the Give tab, where the payment began.
export function redirectSystemPath({ path }: { path: string }) {
  return path.includes("stripe-redirect") ? "/give" : path;
}
