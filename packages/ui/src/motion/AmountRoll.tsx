import { useEffect, useRef } from "react";
import {
  type StyleProp,
  StyleSheet,
  Text,
  type TextStyle,
  View,
} from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from "react-native-reanimated";
import { useMotion } from "./MotionProvider";

// An amount whose digits roll when it changes. Each place is keyed from the right, so
// going from $5.00 to $25.00 moves only the digits that changed.
export function AmountRoll({
  text,
  style,
}: {
  text: string;
  style?: StyleProp<TextStyle>;
}) {
  const chars = [...text];
  return (
    <View accessible accessibilityLabel={text} style={styles.row}>
      {chars.map((char, i) => (
        <Digit
          // biome-ignore lint/suspicious/noArrayIndexKey: a place in the number is its identity
          key={chars.length - i}
          char={char}
          order={chars.length - 1 - i}
          style={style}
        />
      ))}
    </View>
  );
}

function Digit({
  char,
  order,
  style,
}: {
  char: string;
  order: number;
  style?: StyleProp<TextStyle>;
}) {
  const { animate, ms } = useMotion();
  const shown = useSharedValue(1);
  const last = useRef(char);
  useEffect(() => {
    if (last.current === char) return;
    last.current = char;
    if (!animate) return;
    shown.value = 0;
    shown.value = withDelay(
      ms(order * 18),
      withTiming(1, { duration: ms(200) }),
    );
  }, [char, order, animate, ms, shown]);
  const roll = useAnimatedStyle(() => ({
    opacity: 0.2 + 0.8 * shown.value,
    transform: [{ translateY: (1 - shown.value) * 12 }],
  }));
  return (
    <Animated.View style={roll}>
      <Text style={[style, styles.digit]}>{char}</Text>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row" },
  digit: { fontVariant: ["tabular-nums"] },
});
