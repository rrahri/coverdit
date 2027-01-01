import { type ReactNode, useEffect } from "react";
import { View } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { useMotion } from "./MotionProvider";

// A picture that fills from the bottom and settles with a small swell, for the
// moment something kind has happened. `empty` is what shows before and `full`
// what rises over it; both are drawn at `size`. With `play` it starts empty and
// fills once it is on screen; without, it is simply full.
export function FillUp({
  size,
  empty,
  full,
  filled = true,
  play = false,
}: {
  size: number;
  empty: ReactNode;
  full: ReactNode;
  filled?: boolean;
  play?: boolean;
}) {
  const { animate, ms, amount, moments } = useMotion();
  const moves = animate && moments.heart;
  const level = useSharedValue(filled && !(play && moves) ? 1 : 0);
  const swell = useSharedValue(1);
  useEffect(() => {
    if (!moves) {
      level.value = filled ? 1 : 0;
      return;
    }
    level.value = withTiming(filled ? 1 : 0, {
      duration: ms(400),
      easing: Easing.out(Easing.cubic),
    });
    if (filled) {
      swell.value = withDelay(
        ms(320),
        withSequence(
          withTiming(1 + 0.14 * amount, { duration: ms(110) }),
          withTiming(1, { duration: ms(200) }),
        ),
      );
    }
  }, [filled, moves, ms, amount, level, swell]);
  const rise = useAnimatedStyle(() => ({ height: level.value * size }));
  const settle = useAnimatedStyle(() => ({
    transform: [{ scale: swell.value }],
  }));
  return (
    <Animated.View
      style={[{ width: size, height: size }, settle]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <View style={{ position: "absolute", top: 0, left: 0 }}>{empty}</View>
      <Animated.View
        style={[
          {
            position: "absolute",
            bottom: 0,
            left: 0,
            width: size,
            overflow: "hidden",
          },
          rise,
        ]}
      >
        <View
          style={{
            position: "absolute",
            bottom: 0,
            left: 0,
            width: size,
            height: size,
          }}
        >
          {full}
        </View>
      </Animated.View>
    </Animated.View>
  );
}
