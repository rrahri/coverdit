import { useEffect } from "react";
import { View } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { colors } from "../theme";
import { useMotion } from "./MotionProvider";

function Dot({ state }: { state: "done" | "now" | "ahead" }) {
  const { animate, ms } = useMotion();
  const size = useSharedValue(state === "now" ? 1.25 : 1);
  useEffect(() => {
    const to = state === "now" ? 1.25 : 1;
    size.value = animate
      ? withSpring(to, { damping: 11, stiffness: 220 })
      : withTiming(to, { duration: ms(0) });
  }, [animate, ms, size, state]);
  const grow = useAnimatedStyle(() => ({ transform: [{ scale: size.value }] }));
  return (
    <Animated.View
      style={[
        {
          width: 18,
          height: 18,
          borderRadius: 9,
          borderWidth: 3,
          borderColor: colors.white,
          backgroundColor:
            state === "done"
              ? colors.teal
              : state === "now"
                ? colors.gold
                : colors.line,
        },
        grow,
      ]}
    />
  );
}

// Where someone is in a form with several steps: a bar that fills as they go, with
// a dot at the end of each step. `step` counts from 1.
export function StepProgress({ step, of }: { step: number; of: number }) {
  const { ms } = useMotion();
  const filled = useSharedValue(step / of);
  useEffect(() => {
    filled.value = withTiming(step / of, {
      duration: ms(450),
      easing: Easing.out(Easing.cubic),
    });
  }, [filled, ms, of, step]);
  const bar = useAnimatedStyle(() => ({ width: `${filled.value * 100}%` }));
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={`Step ${step} of ${of}`}
      accessibilityValue={{ min: 0, max: of, now: step }}
      style={{ height: 18, justifyContent: "center" }}
    >
      <View
        style={{
          height: 8,
          borderRadius: 4,
          backgroundColor: colors.line,
          overflow: "hidden",
        }}
      >
        <Animated.View
          style={[
            { height: 8, borderRadius: 4, backgroundColor: colors.teal },
            bar,
          ]}
        />
      </View>
      <View
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          flexDirection: "row",
        }}
      >
        {Array.from({ length: of }, (_, i) => (
          <View
            // biome-ignore lint/suspicious/noArrayIndexKey: the steps never reorder
            key={i}
            style={{ flex: 1, alignItems: "flex-end" }}
          >
            <Dot
              state={i + 1 < step ? "done" : i + 1 === step ? "now" : "ahead"}
            />
          </View>
        ))}
      </View>
    </View>
  );
}
