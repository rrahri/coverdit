import { logger } from "./logger";

const ENDPOINT = "https://geocoding.geo.census.gov/geocoder/locations/address";
const TIMEOUT_MS = 5000;

export type Place = {
  address: string;
  city: string;
  state: string;
  postalCode: string;
};

// Looks a US street address up with the Census Bureau's free geocoder and returns
// where it is, or null if it could not be found or the service did not answer in
// time. A sign-up is never refused because of this; an admin can try again.
export async function geocode(
  place: Place,
): Promise<{ latitude: number; longitude: number } | null> {
  const url = new URL(ENDPOINT);
  url.searchParams.set("street", place.address);
  url.searchParams.set("city", place.city);
  url.searchParams.set("state", place.state);
  url.searchParams.set("zip", place.postalCode);
  url.searchParams.set("benchmark", "Public_AR_Current");
  url.searchParams.set("format", "json");

  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) return null;
    const body = (await response.json()) as {
      result?: {
        addressMatches?: { coordinates?: { x?: number; y?: number } }[];
      };
    };
    const point = body.result?.addressMatches?.[0]?.coordinates;
    if (typeof point?.x !== "number" || typeof point?.y !== "number") {
      return null;
    }
    return { latitude: point.y, longitude: point.x };
  } catch {
    logger.warn("geocode_failed");
    return null;
  }
}
