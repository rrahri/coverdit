import type { Merchant } from "@coverdit/shared";
import Constants from "expo-constants";
import { Linking, Platform } from "react-native";
import type { ArtName } from "./art";

const PICTURES: Record<string, ArtName> = {
  grocery: "food",
  restaurant: "plate",
  cafe: "plate",
  barber_salon: "scissors",
  clothing: "clothes",
  laundry: "wash",
  transit: "bus",
  pantry: "box",
  shelter: "house",
};
export const categoryArt = (place: Merchant): ArtName =>
  PICTURES[place.category] ?? (place.givesForFree ? "box" : "shop");

// Google Maps on Android shows an empty grey box without a key.
export const mapReady =
  Platform.OS === "ios" || Boolean(Constants.expoConfig?.extra?.androidMaps);

export interface Point {
  latitude: number;
  longitude: number;
}

// Straight-line miles.
export function milesBetween(a: Point, b: Point): number {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((b.latitude - a.latitude) * rad) / 2) ** 2 +
    Math.cos(a.latitude * rad) *
      Math.cos(b.latitude * rad) *
      Math.sin(((b.longitude - a.longitude) * rad) / 2) ** 2;
  return 3958.8 * 2 * Math.asin(Math.sqrt(h));
}

// Opens Apple Maps on iPhone, or whichever maps app the person uses on Android.
export function openDirections(
  place: Pick<Merchant, "address" | "city" | "state" | "postalCode">,
) {
  const address = encodeURIComponent(
    `${place.address}, ${place.city}, ${place.state} ${place.postalCode}`,
  );
  return Linking.openURL(
    Platform.OS === "ios"
      ? `https://maps.apple.com/?daddr=${address}`
      : `geo:0,0?q=${address}`,
  );
}
