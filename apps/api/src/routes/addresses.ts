import type { AddressSuggestResponse } from "@coverdit/shared";
import type { Context } from "hono";
import type { Env } from "../env";
import { type Near, suggestAddresses } from "../lib/addressSuggest";

const MIN_LETTERS = 3;
const MAX_LETTERS = 120;

// Cloudflare tells us roughly where a request comes from, to the nearest city. It is
// used only to put nearby addresses first, and is not stored.
function whereabouts(request: Request): Near | null {
  const cf = (request as { cf?: Record<string, unknown> }).cf;
  if (cf?.latitude == null || cf.longitude == null) return null;
  const latitude = Number(cf.latitude);
  const longitude = Number(cf.longitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  const inUs = cf.country === "US";
  return {
    latitude,
    longitude,
    city: inUs && typeof cf.city === "string" ? cf.city : undefined,
    state:
      inUs && typeof cf.regionCode === "string" ? cf.regionCode : undefined,
  };
}

// Address suggestions while someone types, for the website's and the app's sign-up.
export async function suggestAddress(c: Context<{ Bindings: Env }>) {
  const query = (c.req.query("q") ?? "").trim().slice(0, MAX_LETTERS);
  const body: AddressSuggestResponse = {
    suggestions:
      query.length < MIN_LETTERS
        ? []
        : await suggestAddresses(query, whereabouts(c.req.raw)),
  };
  // Answers depend on where the person is, so only their own device may reuse one.
  c.header("Cache-Control", "private, max-age=300");
  return c.json(body);
}
