import { type ReactNode, useEffect } from "react";
import type { StyleProp, ViewStyle } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from "react-native-reanimated";
import { useMotion } from "./MotionProvider";

// Content that rises a little into place when a screen opens. Give neighbours 0, 1, 2…
// as `order` to stagger them.
export function RiseIn({
  order = 0,
  children,
  style,
}: {
  order?: number;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const { animate, ms, amount } = useMotion();
  const shown = useSharedValue(animate ? 0 : 1);
  useEffect(() => {
    shown.value = animate
      ? withDelay(
          ms(Math.min(order, 8) * 45),
          withTiming(1, {
            duration: ms(320),
            easing: Easing.out(Easing.cubic),
          }),
        )
      : 1;
  }, [animate, ms, order, shown]);
  const rise = useAnimatedStyle(() => ({
    opacity: shown.value,
    transform: [{ translateY: (1 - shown.value) * 14 * amount }],
  }));
  return <Animated.View style={[style, rise]}>{children}</Animated.View>;
}
