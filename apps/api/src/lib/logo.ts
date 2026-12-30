import type { Env } from "../env";

export type StoredLogo = {
  // A logo sent with the website's sign-up form, as base64 in the row.
  data: string | null;
  // A logo sent from the app: the name of its file in the MEDIA bucket.
  key: string | null;
  type: string | null;
};

// The bytes of a business's logo, wherever it is kept, or null when it has none.
export async function logoBytes(
  env: Env,
  logo: StoredLogo | undefined,
): Promise<{ bytes: ArrayBuffer; type: string } | null> {
  if (!logo?.type) return null;
  if (logo.key) {
    const file = await env.MEDIA?.get(logo.key);
    return file ? { bytes: await file.arrayBuffer(), type: logo.type } : null;
  }
  if (!logo.data) return null;
  return {
    bytes: Uint8Array.from(atob(logo.data), (ch) => ch.charCodeAt(0))
      .buffer as ArrayBuffer,
    type: logo.type,
  };
}

// Headers for sending a logo to a browser or the app. The bytes came from a
// stranger, so never let a browser guess another type.
export const logoHeaders = (type: string, cacheControl: string) => ({
  "Content-Type": type,
  "Cache-Control": cacheControl,
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'",
});
