import type { ReactNode } from "react";
import {
  Pressable,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useMotion } from "./MotionProvider";

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

// Anything you can press. It gives a little under the finger and springs back.
export function PressScale({
  children,
  style,
  onPress,
  disabled,
  to = 0.97,
  ...rest
}: Omit<PressableProps, "style" | "children"> & {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  to?: number;
}) {
  const { animate, ms, tick, amount } = useMotion();
  const down = useSharedValue(0);
  const scale = useAnimatedStyle(() => ({
    transform: [{ scale: 1 - down.value * (1 - to) * amount }],
  }));
  return (
    <AnimatedPressable
      accessibilityRole="button"
      accessibilityState={{ disabled: Boolean(disabled) }}
      {...rest}
      disabled={disabled}
      onPressIn={(event) => {
        if (animate) down.value = withTiming(1, { duration: ms(90) });
        rest.onPressIn?.(event);
      }}
      onPressOut={(event) => {
        down.value = withTiming(0, { duration: ms(180) });
        rest.onPressOut?.(event);
      }}
      onPress={(event) => {
        tick();
        onPress?.(event);
      }}
      style={[style, scale]}
    >
      {children}
    </AnimatedPressable>
  );
}
