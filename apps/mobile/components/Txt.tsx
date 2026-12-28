import { colors } from "@coverdit/ui";
import { StyleSheet, Text, type TextProps } from "react-native";

const kinds = StyleSheet.create({
  h1: { fontFamily: "Bold", fontSize: 30, lineHeight: 36, letterSpacing: -0.7 },
  h2: { fontFamily: "Bold", fontSize: 20, lineHeight: 26, letterSpacing: -0.2 },
  strong: { fontFamily: "Bold", fontSize: 17, lineHeight: 24 },
  body: { fontFamily: "Regular", fontSize: 17, lineHeight: 25 },
  soft: {
    fontFamily: "Regular",
    fontSize: 16,
    lineHeight: 23,
    color: colors.text,
  },
});

// All the app's text. The families are loaded in app/_layout.tsx.
export function Txt({
  kind = "body",
  style,
  ...rest
}: TextProps & { kind?: keyof typeof kinds }) {
  return (
    <Text
      accessibilityRole={kind === "h1" || kind === "h2" ? "header" : undefined}
      {...rest}
      style={[{ color: colors.navy }, kinds[kind], style]}
    />
  );
}
