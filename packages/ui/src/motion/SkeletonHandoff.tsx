import { type ReactNode, useEffect } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import { colors, radius } from "../theme";
import { useMotion } from "./MotionProvider";
import { RiseIn } from "./RiseIn";

// Grey shapes the size of the rows to come, which give way to the rows in place. Pass
// the real row height so nothing moves when the content lands.
export function SkeletonHandoff({
  loading,
  rows,
  rowHeight,
  gap = 12,
  children,
}: {
  loading: boolean;
  rows: number;
  rowHeight: number;
  gap?: number;
  children: ReactNode;
}) {
  const { animate, ms } = useMotion();
  const pulse = useSharedValue(1);
  useEffect(() => {
    if (loading && animate) {
      pulse.value = withRepeat(
        withTiming(0.45, { duration: ms(700) }),
        -1,
        true,
      );
    } else {
      cancelAnimation(pulse);
      pulse.value = 1;
    }
    return () => cancelAnimation(pulse);
  }, [loading, animate, ms, pulse]);
  const breathe = useAnimatedStyle(() => ({ opacity: pulse.value }));

  if (!loading) return <RiseIn>{children}</RiseIn>;
  return (
    <View
      accessible
      accessibilityLabel="Loading"
      accessibilityState={{ busy: true }}
      style={{ gap }}
    >
      {Array.from({ length: rows }, (_, i) => (
        <Animated.View
          // biome-ignore lint/suspicious/noArrayIndexKey: identical rows that never move
          key={i}
          style={[styles.row, { height: rowHeight }, breathe]}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { borderRadius: radius, backgroundColor: colors.mist },
});
