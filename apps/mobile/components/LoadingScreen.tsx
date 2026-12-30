import { useMotion } from "@coverdit/ui";
import { Image } from "expo-image";
import * as SplashScreen from "expo-splash-screen";
import { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

const LOGO = require("../assets/images/splash.png");
// The logo picture's own background, and the system splash screen's, so nothing flashes.
export const SPLASH_COLOR = "#FDF8EE";

// Covers the app from the moment the system splash screen goes until the app is ready
// and the logo has played: it rises into place, the heart gives one beat, and the
// cover fades to whatever comes next, the sign-in screen included.
export function LoadingScreen({
  ready,
  play,
  logoMs,
  maxMs,
  onGone,
}: {
  ready: boolean;
  play: boolean;
  logoMs: number;
  maxMs: number;
  onGone: () => void;
}) {
  const { animate, ms } = useMotion();
  const [played, setPlayed] = useState(false);
  const opacity = useSharedValue(1);
  const moving = play && animate;
  const arrive = useSharedValue(moving ? 0 : 1);
  const beat = useSharedValue(1);

  // The system splash goes only once there is something to see underneath it.
  const hidden = useRef(false);
  const shown = useCallback(() => {
    if (hidden.current) return;
    hidden.current = true;
    SplashScreen.hideAsync().catch(() => {});
  }, []);

  // The logo plays once, from the moment its picture is on screen. It never keeps
  // anyone waiting longer than the admin's limit, and not at all when switched off.
  const [drawn, setDrawn] = useState(false);
  useEffect(() => {
    if (!moving) {
      if (ready) setPlayed(true);
      return;
    }
    if (!drawn) return;
    const length = Math.min(logoMs, maxMs);
    arrive.value = withTiming(1, {
      duration: length * 0.45,
      easing: Easing.out(Easing.cubic),
    });
    beat.value = withDelay(
      length * 0.5,
      withSequence(
        withTiming(1.06, { duration: length * 0.15 }),
        withTiming(1, { duration: length * 0.2 }),
      ),
    );
    const timer = setTimeout(() => setPlayed(true), length);
    return () => clearTimeout(timer);
  }, [moving, ready, drawn, logoMs, maxMs, arrive, beat]);

  // A picture that fails to draw must not leave the system splash up for ever.
  useEffect(() => {
    const timer = setTimeout(() => {
      shown();
      setDrawn(true);
    }, 800);
    return () => clearTimeout(timer);
  }, [shown]);

  useEffect(() => {
    if (!ready || !played) return;
    shown();
    opacity.value = withTiming(0, { duration: ms(240) }, () => {
      scheduleOnRN(onGone);
    });
  }, [ready, played, ms, onGone, opacity, shown]);

  const fade = useAnimatedStyle(() => ({ opacity: opacity.value }));
  const logo = useAnimatedStyle(() => ({
    opacity: arrive.value,
    transform: [
      { translateY: (1 - arrive.value) * 24 },
      { scale: (0.92 + arrive.value * 0.08) * beat.value },
    ],
  }));
  return (
    <Animated.View
      accessible
      accessibilityLabel="Coverdit is loading"
      style={[StyleSheet.absoluteFill, styles.cover, fade]}
    >
      <Animated.View style={logo}>
        <Image
          source={LOGO}
          style={styles.logo}
          contentFit="contain"
          onDisplay={() => {
            shown();
            setDrawn(true);
          }}
        />
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  cover: {
    backgroundColor: SPLASH_COLOR,
    alignItems: "center",
    justifyContent: "center",
  },
  logo: { width: 240, height: 240 },
});
