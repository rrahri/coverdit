import { type ReactNode, useEffect, useRef } from "react";
import type { StyleProp, ViewStyle } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { useMotion } from "./MotionProvider";

// One small swell that says a tap landed. It plays once each time `on` turns
// true, and with `atStart` also when it first appears already true; never twice
// for one change.
export function PulseConfirm({
  on,
  atStart = false,
  children,
  style,
}: {
  on: boolean;
  atStart?: boolean;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const { animate, ms, amount, moments } = useMotion();
  const size = useSharedValue(1);
  const was = useRef(atStart ? false : on);
  useEffect(() => {
    const turnedOn = on && !was.current;
    was.current = on;
    if (!turnedOn || !animate || !moments.pulse) return;
    size.value = withSequence(
      withTiming(1 + 0.05 * amount, { duration: ms(90) }),
      withTiming(1, { duration: ms(140) }),
    );
  }, [on, animate, moments.pulse, ms, amount, size]);
  const swell = useAnimatedStyle(() => ({
    transform: [{ scale: size.value }],
  }));
  return <Animated.View style={[style, swell]}>{children}</Animated.View>;
}
