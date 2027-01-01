import { type ReactNode, useEffect } from "react";
import type { StyleProp, ViewStyle } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useMotion } from "./MotionProvider";

// What a row becomes when its page opens: it grows into place from a little
// smaller, so the page reads as the thing that was tapped.
export function GrowIn({
  children,
  style,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const { animate, ms, amount, moments } = useMotion();
  const moves = animate && moments.grow;
  const shown = useSharedValue(moves ? 0 : 1);
  useEffect(() => {
    shown.value = moves
      ? withTiming(1, { duration: ms(320), easing: Easing.out(Easing.cubic) })
      : 1;
  }, [moves, ms, shown]);
  const grow = useAnimatedStyle(() => ({
    opacity: 0.4 + shown.value * 0.6,
    transform: [{ scale: 1 - (1 - shown.value) * 0.22 * amount }],
  }));
  return <Animated.View style={[style, grow]}>{children}</Animated.View>;
}
