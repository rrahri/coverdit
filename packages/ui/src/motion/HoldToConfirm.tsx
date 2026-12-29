import { useRef } from "react";
import { Pressable, StyleSheet, Text } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { colors, radius } from "../theme";
import { useMotion } from "./MotionProvider";

// Guards something that cannot be undone. The button fills while it is held and acts
// only once full; letting go early empties it. The hold itself is never shortened, even
// with motion off, because it is the safeguard.
export function HoldToConfirm({
  label,
  onConfirm,
  holdMs = 900,
  disabled = false,
}: {
  label: string;
  onConfirm: () => void;
  holdMs?: number;
  disabled?: boolean;
}) {
  const { ms, success } = useMotion();
  const fill = useSharedValue(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const sweep = useAnimatedStyle(() => ({
    transform: [{ scaleX: fill.value }],
  }));

  const release = () => {
    clearTimeout(timer.current);
    fill.value = withTiming(0, { duration: ms(220) });
  };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint="Hold to confirm"
      accessibilityState={{ disabled }}
      // Screen readers cannot hold, so they get a direct action.
      accessibilityActions={[{ name: "activate", label }]}
      onAccessibilityAction={onConfirm}
      disabled={disabled}
      onPressIn={() => {
        fill.value = withTiming(1, {
          duration: holdMs,
          easing: Easing.linear,
        });
        timer.current = setTimeout(() => {
          success();
          release();
          onConfirm();
        }, holdMs);
      }}
      onPressOut={release}
      style={[styles.button, disabled && styles.disabled]}
    >
      <Animated.View style={[styles.fill, sweep]} />
      <Text style={styles.label}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: 54,
    borderRadius: radius,
    borderWidth: 1.5,
    borderColor: colors.error,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
    paddingHorizontal: 16,
  },
  disabled: { opacity: 0.5 },
  fill: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: "#f3d3cb",
    transformOrigin: "left",
  },
  label: { color: colors.error, fontFamily: "Bold", fontSize: 16 },
});
