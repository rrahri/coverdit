import type { AddressSuggestion } from "@coverdit/shared";
import { logger } from "./logger";

// Photon is a free search service built on OpenStreetMap, with no key. It is asked
// from here, not from the browser or the app, so the service can be swapped for a
// paid one later without a release, and so people's devices never talk to it.
const ENDPOINT = "https://photon.komoot.io/api/";
// Short, because this runs on every pause in typing and Photon is sometimes down.
const TIMEOUT_MS = 1500;
// The Census Bureau checks a typed address against real ones. It needs a street
// number and most of the street name, and does better with a city or ZIP.
const CENSUS =
  "https://geocoding.geo.census.gov/geocoder/locations/onelineaddress";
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

// Roughly where the person is, so nearby addresses come first.
export type Near = {
  latitude: number;
  longitude: number;
  city?: string;
  state?: string;
};

// "230 AUBURN AVE NE" as people write it: "230 Auburn Ave NE".
const DIRECTIONS = new Set(["N", "S", "E", "W", "NE", "NW", "SE", "SW"]);
const tidy = (text: string) =>
  text
    .split(" ")
    .map((word) =>
      DIRECTIONS.has(word)
        ? word
        : word.charAt(0) + word.slice(1).toLowerCase(),
    )
    .join(" ");

// The two services spell the same street differently ("Main St", "Main Street";
// "5th Ave", "Fifth Avenue"), so addresses are compared in one short spelling.
const SHORT: Record<string, string> = {
  street: "st",
  avenue: "ave",
  av: "ave",
  boulevard: "blvd",
  drive: "dr",
  road: "rd",
  lane: "ln",
  court: "ct",
  place: "pl",
  circle: "cir",
  terrace: "ter",
  parkway: "pkwy",
  highway: "hwy",
  square: "sq",
  trail: "trl",
  north: "n",
  south: "s",
  east: "e",
  west: "w",
  northeast: "ne",
  northwest: "nw",
  southeast: "se",
  southwest: "sw",
  first: "1st",
  second: "2nd",
  third: "3rd",
  fourth: "4th",
  fifth: "5th",
  sixth: "6th",
  seventh: "7th",
  eighth: "8th",
  ninth: "9th",
  tenth: "10th",
  saint: "st",
  mount: "mt",
  fort: "ft",
};
const words = (text: string): string[] =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(" ")
    .filter(Boolean)
    .map((word) => SHORT[word] ?? word);

const sameKey = (s: AddressSuggestion) =>
  `${words(s.address).join(" ")}|${words(s.city).join(" ")}|${s.state}`;

const STATE_NAMES = Object.entries(STATE_CODES).map(
  ([name, code]) => [code, words(name).join(" ")] as const,
);

// Drops repeats of one place and puts first the addresses in the city, state or ZIP
// the person typed. Otherwise the order given is kept. A ZIP is filled in from a
// repeat when the first copy had none.
export function mergeSuggestions(
  query: string,
  suggestions: AddressSuggestion[],
): AddressSuggestion[] {
  const out = new Map<string, AddressSuggestion>();
  for (const suggestion of suggestions) {
    const key = sameKey(suggestion);
    const earlier = out.get(key);
    if (!earlier) out.set(key, { ...suggestion });
    else if (!earlier.postalCode) earlier.postalCode = suggestion.postalCode;
  }

  const typed = words(query);
  // Skip the building number, so "30303 Main" is not read as a ZIP.
  const rest = ` ${typed.slice(1).join(" ")} `;
  const zip = typed.slice(1).find((word) => /^\d{5}$/.test(word));
  const place = typed.filter((word) => word !== zip);
  // A state's two letters count only at the end, where people put them; "or", "in"
  // and "me" are also ordinary words.
  const lastWord = place.length > 2 ? place[place.length - 1] : undefined;
  const states = new Set(
    STATE_NAMES.filter(
      ([code, name]) =>
        code.toLowerCase() === lastWord || rest.includes(` ${name} `),
    ).map(([code]) => code),
  );
  const score = (s: AddressSuggestion) =>
    (rest.includes(` ${words(s.city).join(" ")} `) ? 2 : 0) +
    (states.has(s.state) ? 2 : 0) +
    (zip && s.postalCode === zip ? 1 : 0);
  return [...out.values()]
    .map((suggestion, order) => ({
      suggestion,
      order,
      score: score(suggestion),
    }))
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .slice(0, 5)
    .map(({ suggestion }) => suggestion);
}

// Real addresses the Census Bureau matched to the typed text.
export function fromCensus(body: unknown): AddressSuggestion[] {
  const matches = (
    body as {
      result?: {
        addressMatches?: {
          matchedAddress?: string;
          addressComponents?: { city?: string; state?: string; zip?: string };
        }[];
      };
    } | null
  )?.result?.addressMatches;
  if (!Array.isArray(matches)) return [];
  const out: AddressSuggestion[] = [];
  for (const match of matches) {
    const street = match.matchedAddress?.split(",")[0]?.trim();
    const { city, state, zip } = match.addressComponents ?? {};
    if (!street || !city || !state || !/^[A-Z]{2}$/.test(state)) continue;
    out.push({
      address: tidy(street).slice(0, 120),
      city: tidy(city).slice(0, 80),
      state,
      postalCode: /^\d{5}/.exec(zip ?? "")?.[0] ?? "",
    });
  }
  return out;
}

async function census(address: string): Promise<AddressSuggestion[]> {
  const url = new URL(CENSUS);
  url.searchParams.set("address", address);
  url.searchParams.set("benchmark", "Public_AR_Current");
  url.searchParams.set("format", "json");
  const response = await fetch(url, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  return response.ok ? fromCensus(await response.json()) : [];
}

// "230 Aub" is building 230 on a street that starts "Aub". Free map data knows far
// more streets than building numbers, so the two are looked up separately.
export function splitQuery(query: string): { number?: string; street: string } {
  const match = /^\s*(\d+[A-Za-z]?)\s+(.*)$/.exec(query);
  return match
    ? { number: match[1], street: (match[2] ?? "").trim() }
    : { street: query.trim() };
}

const featuresOf = (body: unknown): Feature[] => {
  const features = (body as { features?: unknown } | null)?.features;
  return Array.isArray(features) ? (features as Feature[]) : [];
};

// Turns the service's answers into addresses we can use: in the US, with a street, a
// city and a state we know. Buildings the map knows come first, then streets that
// match, carrying the number the person typed.
export function toSuggestions(
  query: string,
  houses: unknown,
  streets: unknown = null,
): AddressSuggestion[] {
  const { number: typedNumber } = splitQuery(query);
  const out = new Map<string, AddressSuggestion>();
  // Buildings the map knows; their ZIP is right and is never blanked.
  const buildings = new Set<string>();

  const add = (p: Feature["properties"], isStreet: boolean) => {
    if (!p || p.countrycode !== "US") return;
    const street = p.type === "street" ? (p.street ?? p.name) : p.street;
    const state = STATE_CODES[p.state ?? ""];
    const number = isStreet ? typedNumber : p.housenumber;
    if (!street || !p.city || !state) return;
    if (!isStreet && !number) return;
    // A building with another number than the one typed is a different place.
    if (!isStreet && typedNumber && number !== typedNumber) return;
    const postalCode = /^\d{5}/.exec(p.postcode ?? "")?.[0] ?? "";
    const address = (number ? `${number} ${street}` : street).slice(0, 120);
    const key = `${address}|${p.city}|${state}`.toLowerCase();
    const earlier = out.get(key);
    if (!isStreet) buildings.add(key);
    if (!earlier) {
      out.set(key, { address, city: p.city.slice(0, 80), state, postalCode });
    } else if (
      isStreet &&
      !buildings.has(key) &&
      earlier.postalCode !== postalCode
    ) {
      // A long street crosses ZIP codes and we cannot tell which one this number
      // is in, so leave the ZIP for the person to type.
      earlier.postalCode = "";
    }
  };

  for (const { properties } of featuresOf(houses)) add(properties, false);
  for (const { properties } of featuresOf(streets)) add(properties, true);
  return [...out.values()].slice(0, 5);
}

async function search(
  query: string,
  layer: "house" | "street",
  near: Near | null,
): Promise<unknown> {
  const url = new URL(ENDPOINT);
  url.searchParams.set("q", query);
  url.searchParams.set("limit", "8");
  url.searchParams.set("lang", "en");
  url.searchParams.set("bbox", US_BOX);
  url.searchParams.set("layer", layer);
  if (near) {
    url.searchParams.set("lat", String(near.latitude));
    url.searchParams.set("lon", String(near.longitude));
  }
  const response = await fetch(url, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  return response.ok ? await response.json() : null;
}

// Addresses that match what someone has typed so far. An empty list on any failure:
// the form still works by typing the whole address.
export async function suggestAddresses(
  query: string,
  near: Near | null = null,
): Promise<AddressSuggestion[]> {
  const { number, street } = splitQuery(query);
  if (street.length < 2) return [];
  const quietly = <T>(promise: Promise<T>, otherwise: T) =>
    promise.catch(() => {
      logger.warn("address_suggest_failed");
      return otherwise;
    });
  // The Census lookup needs a number and a street name of some length. It is asked
  // twice: as typed, and with the person's own city added in case they left it out.
  const checkable = number && street.length >= 5;
  const local =
    checkable && near?.city && near.state
      ? `${query}, ${near.city}, ${near.state}`
      : null;
  const [nearby, asTyped, houses, streets] = await Promise.all([
    local ? quietly(census(local), []) : [],
    checkable ? quietly(census(query), []) : [],
    number ? quietly(search(query, "house", near), null) : null,
    quietly(search(street, "street", near), null),
  ]);

  // Checked addresses first, then what the map knows.
  return mergeSuggestions(query, [
    ...nearby,
    ...asTyped,
    ...toSuggestions(query, houses, streets),
  ]);
}
