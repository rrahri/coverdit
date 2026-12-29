import { PressScale, colors } from "@coverdit/ui";
import { type Href, router } from "expo-router";
import { StyleSheet } from "react-native";
import { Txt } from "./Txt";

// "Back" at the top of a screen that is not a tab. Goes to `home` when the screen
// was opened by a link and there is nothing to go back to.
export function BackLink({ home = "/" }: { home?: Href }) {
  return (
    <PressScale
      onPress={() =>
        router.canGoBack() ? router.back() : router.replace(home)
      }
      accessibilityRole="button"
      style={styles.back}
    >
      <Txt kind="strong" style={{ color: colors.link }}>
        Back
      </Txt>
    </PressScale>
  );
}

const styles = StyleSheet.create({
  back: { alignSelf: "flex-start", minHeight: 44, justifyContent: "center" },
});
