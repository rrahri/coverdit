import { colors, radius } from "@coverdit/ui";
import { StyleSheet } from "react-native";

// Shapes the wall, ticket and manage screens share.
export const shared = StyleSheet.create({
  grow: { flex: 1 },
  row: { flexDirection: "row", alignItems: "center", gap: 12 },
  card: {
    gap: 12,
    padding: 14,
    borderRadius: radius,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
  },
  solid: {
    minHeight: 48,
    paddingHorizontal: 16,
    borderRadius: radius,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.navy,
  },
  gold: {
    minHeight: 48,
    paddingHorizontal: 16,
    borderRadius: radius,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.gold,
  },
  outline: {
    minHeight: 48,
    paddingHorizontal: 16,
    borderRadius: radius,
    borderWidth: 1.5,
    borderColor: colors.navy,
    alignItems: "center",
    justifyContent: "center",
  },
  off: { opacity: 0.45 },
  notice: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    padding: 16,
    borderRadius: radius,
    backgroundColor: colors.cream,
  },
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
  error: { color: colors.error, fontFamily: "Bold" },
  white: { color: colors.white },
});
