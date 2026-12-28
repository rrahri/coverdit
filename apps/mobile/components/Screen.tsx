import { colors } from "@coverdit/ui";
import type { ReactNode } from "react";
import { ScrollView, StyleSheet } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

// A scrolling page with the app's margins. `form` keeps the focused field above the
// keyboard, moving in step with it.
export function Screen({
  children,
  form = false,
}: {
  children: ReactNode;
  form?: boolean;
}) {
  const insets = useSafeAreaInsets();
  const Scroll = form ? KeyboardAwareScrollView : ScrollView;
  return (
    <Scroll
      style={styles.page}
      contentContainerStyle={[styles.content, { paddingTop: insets.top + 20 }]}
      keyboardShouldPersistTaps="handled"
    >
      {children}
    </Scroll>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.white },
  content: {
    width: "100%",
    maxWidth: 560,
    alignSelf: "center",
    paddingHorizontal: 22,
    paddingBottom: 32,
    gap: 16,
  },
});
