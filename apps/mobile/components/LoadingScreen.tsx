import { colors, useMotion } from "@coverdit/ui";
import { useEvent, useEventListener } from "expo";
import { Image } from "expo-image";
import * as SplashScreen from "expo-splash-screen";
import { VideoView, useVideoPlayer } from "expo-video";
import { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

const LOGO = require("../assets/video/logo.mp4");
const STILL = require("../assets/images/splash.png");

// Covers the app from the moment the system splash screen goes until the app is ready
// and the logo has played. Same background as the splash screen, so nothing flashes.
export function LoadingScreen({
  ready,
  playVideo,
  maxMs,
  onGone,
}: {
  ready: boolean;
  playVideo: boolean;
  maxMs: number;
  onGone: () => void;
}) {
  const { animate, ms } = useMotion();
  const [played, setPlayed] = useState(false);
  const opacity = useSharedValue(1);
  const showVideo = playVideo && animate;

  // The system splash goes only once there is something to see underneath it.
  const hidden = useRef(false);
  const hideSplash = useCallback(() => {
    if (hidden.current) return;
    hidden.current = true;
    SplashScreen.hideAsync().catch(() => {});
  }, []);

  // A video that is slow, broken or switched off must never keep anyone waiting.
  useEffect(() => {
    if (!ready) return;
    if (!showVideo) {
      hideSplash();
      setPlayed(true);
      return;
    }
    const timer = setTimeout(() => {
      hideSplash();
      setPlayed(true);
    }, maxMs);
    return () => clearTimeout(timer);
  }, [ready, showVideo, maxMs, hideSplash]);

  useEffect(() => {
    if (!ready || !played) return;
    opacity.value = withTiming(0, { duration: ms(240) }, () => {
      scheduleOnRN(onGone);
    });
  }, [ready, played, ms, onGone, opacity]);

  const fade = useAnimatedStyle(() => ({ opacity: opacity.value }));
  return (
    <Animated.View
      accessible
      accessibilityLabel="Coverdit is loading"
      style={[StyleSheet.absoluteFill, styles.cover, fade]}
    >
      {ready && showVideo ? (
        <LogoVideo onFirstFrame={hideSplash} onEnd={() => setPlayed(true)} />
      ) : (
        <Image source={STILL} style={styles.still} contentFit="contain" />
      )}
    </Animated.View>
  );
}

function LogoVideo({
  onFirstFrame,
  onEnd,
}: {
  onFirstFrame: () => void;
  onEnd: () => void;
}) {
  const player = useVideoPlayer(LOGO, (p) => {
    p.muted = true;
    p.loop = false;
    // Leave the person's music playing.
    p.audioMixingMode = "mixWithOthers";
    p.play();
  });
  const { status } = useEvent(player, "statusChange", {
    status: player.status,
  });
  useEffect(() => {
    if (status === "error") onEnd();
  }, [status, onEnd]);
  useEventListener(player, "playToEnd", onEnd);
  return (
    <VideoView
      player={player}
      style={styles.video}
      contentFit="contain"
      nativeControls={false}
      surfaceType="textureView"
      onFirstFrameRender={onFirstFrame}
    />
  );
}

const styles = StyleSheet.create({
  cover: {
    backgroundColor: colors.sky,
    alignItems: "center",
    justifyContent: "center",
  },
  video: { width: "100%", maxWidth: 480, aspectRatio: 1 },
  still: { width: 120, height: 120 },
});
