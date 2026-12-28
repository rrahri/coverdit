import { useEffect } from "react";
import { Pressable, StyleSheet } from "react-native";
import Animated, {
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { colors } from "../theme";
import { useMotion } from "./MotionProvider";

const TRAVEL = 26;

// A switch whose thumb stretches as it travels and squashes back when it lands.
export function ToggleSquash({
  value,
  onChange,
  label,
  disabled = false,
}: {
  value: boolean;
  onChange: (value: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  const { animate, ms, tick } = useMotion();
  const on = useSharedValue(value ? 1 : 0);
  const stretch = useSharedValue(1);

  useEffect(() => {
    if (!animate) {
      on.value = value ? 1 : 0;
      return;
    }
    on.value = withSpring(value ? 1 : 0, {
      duration: ms(180),
      dampingRatio: 0.75,
    });
    stretch.value = withSequence(
      withTiming(1.25, { duration: ms(80) }),
      withTiming(1, { duration: ms(120) }),
    );
  }, [value, animate, ms, on, stretch]);

  const track = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(
      on.value,
      [0, 1],
      [colors.field, colors.teal],
    ),
  }));
  const thumb = useAnimatedStyle(() => ({
    transform: [
      { translateX: on.value * TRAVEL },
      { scaleX: stretch.value },
      { scaleY: 2 - stretch.value },
    ],
  }));
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: value, disabled }}
      disabled={disabled}
      hitSlop={8}
      onPress={() => {
        tick();
        onChange(!value);
      }}
      style={disabled && styles.disabled}
    >
      <Animated.View style={[styles.track, track]}>
        <Animated.View style={[styles.thumb, thumb]} />
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  track: { width: 62, height: 36, borderRadius: 9, padding: 4 },
  thumb: {
    width: 28,
    height: 28,
    borderRadius: 6,
    backgroundColor: colors.white,
  },
  disabled: { opacity: 0.5 },
});
