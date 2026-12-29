import type { AddressSuggestion } from "@coverdit/shared";
import { PressScale, colors, radius } from "@coverdit/ui";
import * as Location from "expo-location";
import { useEffect, useRef, useState } from "react";
import { Platform, StyleSheet, TextInput, View } from "react-native";
import { api } from "../lib/api";
import { Txt } from "./Txt";

// Apple limits how often a phone may ask, so wait for a real pause in typing.
const WAIT_MS = 450;
const MIN_LETTERS = 3;

const keyOf = (s: AddressSuggestion) =>
  `${s.address}|${s.city}|${s.state}`.toLowerCase();

// On an iPhone, Apple's own address lookup, the one Apple Maps uses. It runs on the
// phone, needs no key and no location permission, and knows far more building
// numbers than the free map data behind our own API. Android asks for location
// permission before it will do this, so there the API's answers are used alone.
async function fromApple(query: string): Promise<AddressSuggestion[]> {
  if (Platform.OS !== "ios") return [];
  const typedNumber = /^\s*(\d+[A-Za-z]?)\s/.exec(query)?.[1];
  const points = await Location.geocodeAsync(query);
  const out: AddressSuggestion[] = [];
  for (const point of points.slice(0, 3)) {
    const [place] = await Location.reverseGeocodeAsync(point);
    if (!place || place.isoCountryCode !== "US") continue;
    const state = place.region?.trim().toUpperCase() ?? "";
    // Turning a point back into an address can land next door, so the number the
    // person typed wins over the one Apple gives back.
    const number = typedNumber ?? place.streetNumber;
    if (!place.street || !place.city || !/^[A-Z]{2}$/.test(state)) continue;
    out.push({
      address: (number ? `${number} ${place.street}` : place.street).slice(
        0,
        120,
      ),
      city: place.city.slice(0, 80),
      state,
      postalCode: /^\d{5}/.exec(place.postalCode ?? "")?.[0] ?? "",
    });
  }
  return out;
}

// Apple's answers first, then our API's, without repeats. Either may fail on its
// own; the other still shows.
async function lookUp(query: string): Promise<AddressSuggestion[]> {
  const [apple, ours] = await Promise.allSettled([
    fromApple(query),
    api.suggestAddress(query).then((body) => body.suggestions),
  ]);
  const out = new Map<string, AddressSuggestion>();
  for (const result of [apple, ours]) {
    if (result.status !== "fulfilled") continue;
    for (const suggestion of result.value) {
      if (!out.has(keyOf(suggestion))) out.set(keyOf(suggestion), suggestion);
    }
  }
  return [...out.values()].slice(0, 5);
}

// A street address field that offers matches while the person types. Picking one
// hands the whole address to `onPick`. Typing it all by hand works too: when the
// search finds nothing, or there is no connection, the field is a plain field.
export function AddressField({
  value,
  onChangeText,
  onPick,
  invalid = false,
}: {
  value: string;
  onChangeText: (text: string) => void;
  onPick: (suggestion: AddressSuggestion) => void;
  invalid?: boolean;
}) {
  const [found, setFound] = useState<AddressSuggestion[]>([]);
  // What the person last typed themselves. A picked address must not search again.
  const typed = useRef("");

  useEffect(() => {
    const query = value.trim();
    if (query !== typed.current || query.length < MIN_LETTERS) {
      setFound([]);
      return;
    }
    let current = true;
    const timer = setTimeout(() => {
      void lookUp(query).then((suggestions) => {
        if (current) setFound(suggestions);
      });
    }, WAIT_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [value]);

  return (
    <View style={styles.wrap}>
      <TextInput
        value={value}
        onChangeText={(text) => {
          typed.current = text.trim();
          onChangeText(text);
        }}
        placeholder="Street address"
        placeholderTextColor={colors.text}
        accessibilityLabel="Street address"
        accessibilityHint="Matching addresses appear below as you type"
        autoComplete="street-address"
        textContentType="streetAddressLine1"
        autoCapitalize="words"
        autoCorrect={false}
        maxLength={120}
        style={[styles.input, invalid && styles.invalid]}
      />
      {found.length > 0 ? (
        <View style={styles.list} accessibilityRole="list">
          {found.map((suggestion) => (
            <PressScale
              key={keyOf(suggestion)}
              accessibilityRole="button"
              accessibilityLabel={`Use ${suggestion.address}, ${suggestion.city}, ${suggestion.state}`}
              onPress={() => {
                typed.current = "";
                setFound([]);
                onPick(suggestion);
              }}
              style={styles.item}
            >
              <Txt kind="strong">{suggestion.address}</Txt>
              <Txt kind="soft">
                {suggestion.city}, {suggestion.state} {suggestion.postalCode}
              </Txt>
            </PressScale>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 6 },
  input: {
    minHeight: 54,
    borderWidth: 1.5,
    borderColor: colors.field,
    borderRadius: radius,
    paddingHorizontal: 16,
    fontFamily: "Regular",
    fontSize: 17,
    color: colors.navy,
  },
  invalid: { borderColor: colors.error },
  list: {
    borderWidth: 1.5,
    borderColor: colors.navy,
    borderRadius: radius,
    backgroundColor: colors.white,
    padding: 6,
  },
  item: {
    minHeight: 52,
    justifyContent: "center",
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
  },
});
