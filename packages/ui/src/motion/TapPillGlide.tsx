import { type ReactNode, useEffect, useRef, useState } from "react";
import {
  Pressable,
  type StyleProp,
  StyleSheet,
  View,
  type ViewStyle,
} from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { useMotion } from "./MotionProvider";

export interface PillOption<T> {
  value: T;
  label: string;
}

// One pill that slides between choices of equal width, stretching a little as it goes.
// A value that matches no option hides the pill, such as a typed amount.
export function TapPillGlide<T extends string | number>({
  options,
  value,
  onChange,
  renderOption,
  label,
  role = "radio",
  height = 52,
  gap = 6,
  style,
  pillStyle,
}: {
  options: readonly PillOption<T>[];
  value: T | null;
  onChange: (value: T) => void;
  renderOption: (option: PillOption<T>, selected: boolean) => ReactNode;
  label: string;
  role?: "radio" | "tab";
  height?: number;
  gap?: number;
  style?: StyleProp<ViewStyle>;
  pillStyle?: StyleProp<ViewStyle>;
}) {
  const { animate, ms, tick } = useMotion();
  const [width, setWidth] = useState(0);
  const index = options.findIndex((o) => o.value === value);
  const each = width
    ? (width - gap * (options.length - 1)) / options.length
    : 0;

  const x = useSharedValue(0);
  const stretch = useSharedValue(1);
  const shown = useSharedValue(0);
  // False until the pill has been put somewhere, so it never slides in from the edge
  // on the first frame.
  const placed = useRef(false);

  useEffect(() => {
    if (!each) return;
    if (index < 0) {
      shown.value = withTiming(0, { duration: ms(140) });
      return;
    }
    const to = index * (each + gap);
    if (animate && placed.current) {
      x.value = withSpring(to, { duration: ms(260), dampingRatio: 0.85 });
      stretch.value = withSequence(
        withTiming(1.08, { duration: ms(90) }),
        withTiming(1, { duration: ms(170) }),
      );
      shown.value = withTiming(1, { duration: ms(140) });
    } else {
      x.value = to;
      shown.value = 1;
    }
    placed.current = true;
  }, [index, each, gap, animate, ms, x, stretch, shown]);

  const pill = useAnimatedStyle(() => ({
    opacity: shown.value,
    transform: [{ translateX: x.value }, { scaleX: stretch.value }],
  }));

  return (
    <View
      accessibilityRole={role === "tab" ? "tablist" : "radiogroup"}
      accessibilityLabel={label}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      style={[styles.row, { height, gap }, style]}
    >
      <Animated.View
        pointerEvents="none"
        style={[styles.pill, { width: each, height }, pillStyle, pill]}
      />
      {options.map((option, i) => (
        <Pressable
          key={option.value}
          accessibilityRole={role}
          accessibilityLabel={option.label}
          accessibilityState={
            role === "tab"
              ? { selected: i === index }
              : { checked: i === index }
          }
          onPress={() => {
            if (i !== index) tick();
            onChange(option.value);
          }}
          style={styles.option}
        >
          {renderOption(option, i === index)}
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row" },
  pill: { position: "absolute", left: 0, top: 0 },
  option: { flex: 1, alignItems: "center", justifyContent: "center" },
});
