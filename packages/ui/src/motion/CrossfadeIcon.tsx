import { type ReactNode, useEffect } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useMotion } from "./MotionProvider";

// Swaps one icon for another without a hard cut. The spec's blur is left out until it
// has been measured on a slow phone. Put the accessible label on the parent button.
export function CrossfadeIcon({
  second,
  a,
  b,
}: {
  // Shows `b` when true, `a` when false.
  second: boolean;
  a: ReactNode;
  b: ReactNode;
}) {
  const { ms } = useMotion();
  const mix = useSharedValue(second ? 1 : 0);
  useEffect(() => {
    mix.value = withTiming(second ? 1 : 0, { duration: ms(160) });
  }, [second, ms, mix]);
  const first = useAnimatedStyle(() => ({
    opacity: interpolate(mix.value, [0, 0.6], [1, 0], "clamp"),
    transform: [{ scale: interpolate(mix.value, [0, 1], [1, 0.7]) }],
  }));
  const last = useAnimatedStyle(() => ({
    opacity: interpolate(mix.value, [0.4, 1], [0, 1], "clamp"),
    transform: [{ scale: interpolate(mix.value, [0, 1], [0.7, 1]) }],
  }));
  return (
    <View>
      <Animated.View style={first}>{a}</Animated.View>
      <Animated.View style={[StyleSheet.absoluteFill, last]}>{b}</Animated.View>
    </View>
  );
}
