import type { AddressSuggestResponse } from "@coverdit/shared";
import type { Context } from "hono";
import type { Env } from "../env";
import { suggestAddresses } from "../lib/addressSuggest";

const MIN_LETTERS = 4;
const MAX_LETTERS = 120;

// Address suggestions while someone types, for the website's and the app's sign-up.
export async function suggestAddress(c: Context<{ Bindings: Env }>) {
  const query = (c.req.query("q") ?? "").trim().slice(0, MAX_LETTERS);
  const body: AddressSuggestResponse = {
    suggestions:
      query.length < MIN_LETTERS ? [] : await suggestAddresses(query),
  };
  // The same few letters are typed by many people; let caches answer the repeats.
  c.header("Cache-Control", "public, max-age=300");
  return c.json(body);
}
