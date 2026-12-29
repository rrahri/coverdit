import type { AddressSuggestion } from "@coverdit/shared";
import { logger } from "./logger";

// Photon is a free search service built on OpenStreetMap, with no key. It is asked
// from here, not from the browser or the app, so the service can be swapped for a
// paid one later without a release, and so people's devices never talk to it.
const ENDPOINT = "https://photon.komoot.io/api/";
const TIMEOUT_MS = 4000;
// West, south, east, north: the fifty states.
const US_BOX = "-179.2,18.8,-66.9,71.5";

const STATE_CODES: Record<string, string> = {
  Alabama: "AL",
  Alaska: "AK",
  Arizona: "AZ",
  Arkansas: "AR",
  California: "CA",
  Colorado: "CO",
  Connecticut: "CT",
  Delaware: "DE",
  "District of Columbia": "DC",
  Florida: "FL",
  Georgia: "GA",
  Hawaii: "HI",
  Idaho: "ID",
  Illinois: "IL",
  Indiana: "IN",
  Iowa: "IA",
  Kansas: "KS",
  Kentucky: "KY",
  Louisiana: "LA",
  Maine: "ME",
  Maryland: "MD",
  Massachusetts: "MA",
  Michigan: "MI",
  Minnesota: "MN",
  Mississippi: "MS",
  Missouri: "MO",
  Montana: "MT",
  Nebraska: "NE",
  Nevada: "NV",
  "New Hampshire": "NH",
  "New Jersey": "NJ",
  "New Mexico": "NM",
  "New York": "NY",
  "North Carolina": "NC",
  "North Dakota": "ND",
  Ohio: "OH",
  Oklahoma: "OK",
  Oregon: "OR",
  Pennsylvania: "PA",
  "Rhode Island": "RI",
  "South Carolina": "SC",
  "South Dakota": "SD",
  Tennessee: "TN",
  Texas: "TX",
  Utah: "UT",
  Vermont: "VT",
  Virginia: "VA",
  Washington: "WA",
  "West Virginia": "WV",
  Wisconsin: "WI",
  Wyoming: "WY",
};

type Feature = {
  properties?: {
    type?: string;
    countrycode?: string;
    housenumber?: string;
    street?: string;
    name?: string;
    city?: string;
    state?: string;
    postcode?: string;
  };
};

// Turns the service's answer into addresses we can use: in the US, with a street, a
// city and a state we know. The map has no house number for many streets, so the
// one the person typed is kept.
export function toSuggestions(
  query: string,
  body: unknown,
): AddressSuggestion[] {
  const features = (body as { features?: Feature[] } | null)?.features;
  if (!Array.isArray(features)) return [];
  const typedNumber = /^\s*(\d+[A-Za-z]?)\s/.exec(query)?.[1];

  const seen = new Set<string>();
  const out: AddressSuggestion[] = [];
  for (const { properties: p } of features) {
    if (!p || p.countrycode !== "US") continue;
    const street = p.type === "street" ? (p.street ?? p.name) : p.street;
    const state = STATE_CODES[p.state ?? ""];
    const number = p.housenumber ?? typedNumber;
    if (!street || !p.city || !state || !number) continue;
    const postalCode = /^\d{5}/.exec(p.postcode ?? "")?.[0] ?? "";
    const address = `${number} ${street}`.slice(0, 120);
    const key = `${address}|${p.city}|${state}`.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ address, city: p.city.slice(0, 80), state, postalCode });
  }
  return out.slice(0, 5);
}

// Addresses that match what someone has typed so far. An empty list on any failure:
// the form still works by typing the whole address.
export async function suggestAddresses(
  query: string,
): Promise<AddressSuggestion[]> {
  const url = new URL(ENDPOINT);
  url.searchParams.set("q", query);
  url.searchParams.set("limit", "8");
  url.searchParams.set("lang", "en");
  url.searchParams.set("bbox", US_BOX);
  url.searchParams.append("layer", "house");
  url.searchParams.append("layer", "street");
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) return [];
    return toSuggestions(query, await response.json());
  } catch {
    logger.warn("address_suggest_failed");
    return [];
  }
}
