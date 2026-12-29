import type { AddressSuggestion } from "@coverdit/shared";
import { PressScale, colors, radius } from "@coverdit/ui";
import { useEffect, useRef, useState } from "react";
import { StyleSheet, TextInput, View } from "react-native";
import { api } from "../lib/api";
import { Txt } from "./Txt";

const WAIT_MS = 300;
const MIN_LETTERS = 4;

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
      api
        .suggestAddress(query)
        .then((body) => {
          if (current) setFound(body.suggestions);
        })
        .catch(() => {
          if (current) setFound([]);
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
              key={`${suggestion.address}|${suggestion.city}|${suggestion.state}`}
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
