import { TapPillGlide, colors } from "@coverdit/ui";
import type { BottomTabBarProps } from "expo-router/js-tabs";
import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { ArtName } from "../lib/art";
import { Art } from "./Art";
import { Txt } from "./Txt";

const PICTURES: Record<string, ArtName> = {
  index: "house",
  map: "map",
  give: "gives",
  held: "receipt",
  account: "person",
  // The business side.
  today: "shop",
  menu: "plate",
  schedule: "calendar",
  money: "card",
  profile: "person",
};

// The bottom tabs. One sand-coloured pill glides to whichever is open.
export function TabBar({
  state,
  descriptors,
  emitter,
  navigateToTab,
  hidden = [],
}: BottomTabBarProps & {
  // Tabs left out for this person, by route name.
  hidden?: string[];
}) {
  const insets = useSafeAreaInsets();
  const options = state.routes
    .filter((route) => !hidden.includes(route.name))
    .map((route) => ({
      value: route.name,
      label: descriptors[route.key]?.options.title ?? route.name,
    }));
  return (
    <View style={[styles.bar, { paddingBottom: Math.max(insets.bottom, 8) }]}>
      <TapPillGlide
        role="tab"
        label="Main"
        height={58}
        options={options}
        value={state.routes[state.index]?.name ?? null}
        onChange={(name) => {
          const route = state.routes.find((r) => r.name === name);
          if (!route) return;
          const event = emitter.emit({
            type: "tabPress",
            target: route.key,
            canPreventDefault: true,
          });
          if (!event.defaultPrevented) navigateToTab(route.key);
        }}
        pillStyle={styles.pill}
        renderOption={(option, selected) => (
          <View style={styles.tab}>
            <Art name={PICTURES[option.value] ?? "house"} size={30} />
            <Txt
              // Fixed height bar: let the text grow a little, not without limit.
              maxFontSizeMultiplier={1.3}
              style={[styles.label, selected && styles.on]}
            >
              {option.label}
            </Txt>
          </View>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
    backgroundColor: colors.white,
    paddingHorizontal: 10,
    paddingTop: 6,
  },
  pill: { backgroundColor: colors.cream, borderRadius: 12 },
  tab: { alignItems: "center", gap: 1 },
  label: { fontSize: 13, lineHeight: 18, color: colors.text },
  on: { fontFamily: "Bold", color: colors.navy },
});
