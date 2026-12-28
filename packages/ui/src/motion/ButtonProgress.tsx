import { type ReactNode, useEffect, useState } from "react";
import {
  ActivityIndicator,
  type StyleProp,
  StyleSheet,
  Text,
  type ViewStyle,
} from "react-native";
import Animated, {
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { colors, radius } from "../theme";
import { useMotion } from "./MotionProvider";
import { PressScale } from "./PressScale";

export type ButtonProgressState = "idle" | "busy" | "done";

const HEIGHT = 58;

// A button that narrows to a circle while its action runs, then shows a check. After
// an error, set the state back to "idle" and show the message beside the button.
export function ButtonProgress({
  state,
  onPress,
  label,
  busyLabel,
  doneLabel,
  children,
  color = colors.navy,
  tint = colors.white,
  disabled = false,
  style,
}: {
  state: ButtonProgressState;
  onPress: () => void;
  // What screen readers say, in each state.
  label: string;
  busyLabel: string;
  doneLabel: string;
  children: ReactNode;
  color?: string;
  tint?: string;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { ms } = useMotion();
  const [width, setWidth] = useState(0);
  const small = useSharedValue(state === "idle" ? 0 : 1);
  const done = useSharedValue(state === "done" ? 1 : 0);

  useEffect(() => {
    small.value = withTiming(state === "idle" ? 0 : 1, { duration: ms(300) });
    done.value = withTiming(state === "done" ? 1 : 0, { duration: ms(200) });
  }, [state, ms, small, done]);

  const shape = useAnimatedStyle(() => ({
    width: width
      ? interpolate(small.value, [0, 1], [width, HEIGHT])
      : ("100%" as const),
    borderRadius: interpolate(small.value, [0, 1], [radius, HEIGHT / 2]),
  }));
  const content = useAnimatedStyle(() => ({
    opacity: interpolate(small.value, [0, 0.4], [1, 0], "clamp"),
  }));
  const spinner = useAnimatedStyle(() => ({
    opacity:
      interpolate(small.value, [0.6, 1], [0, 1], "clamp") * (1 - done.value),
  }));
  const check = useAnimatedStyle(() => ({
    opacity: done.value,
    transform: [{ scale: interpolate(done.value, [0, 1], [0.5, 1]) }],
  }));

  const says =
    state === "busy" ? busyLabel : state === "done" ? doneLabel : label;
  return (
    <PressScale
      // Stays focusable while busy; a press simply does nothing.
      onPress={() => {
        if (state === "idle") onPress();
      }}
      disabled={disabled}
      accessibilityLabel={says}
      accessibilityState={{ busy: state === "busy", disabled }}
      accessibilityLiveRegion="polite"
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      style={[styles.outer, disabled && styles.disabled, style]}
    >
      <Animated.View style={[styles.shape, { backgroundColor: color }, shape]}>
        <Animated.View style={[styles.content, { width }, content]}>
          {children}
        </Animated.View>
        <Animated.View style={[styles.center, spinner]}>
          <ActivityIndicator color={tint} />
        </Animated.View>
        <Animated.View style={[styles.center, check]}>
          <Text style={[styles.check, { color: tint }]}>✓</Text>
        </Animated.View>
      </Animated.View>
    </PressScale>
  );
}

const styles = StyleSheet.create({
  outer: { width: "100%", height: HEIGHT, alignItems: "center" },
  disabled: { opacity: 0.45 },
  shape: {
    height: HEIGHT,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  content: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
    paddingHorizontal: 14,
  },
  center: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  check: { fontSize: 26, fontWeight: "800" },
});
