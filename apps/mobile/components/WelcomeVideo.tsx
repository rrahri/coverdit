import { CrossfadeIcon, PressScale, colors, useMotion } from "@coverdit/ui";
import { useEvent } from "expo";
import { Image } from "expo-image";
import { VideoView, useVideoPlayer } from "expo-video";
import { type ReactNode, useEffect, useState } from "react";
import { AppState, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { SvgXml } from "react-native-svg";

const BUILT_IN = require("../assets/video/welcome.mp4");
const POSTER = require("../assets/images/welcome-poster.jpg");

const PAUSE = `<svg viewBox="0 0 24 24"><path d="M8 5v14M16 5v14" stroke="${colors.navy}" stroke-width="3" stroke-linecap="round"/></svg>`;
const PLAY = `<svg viewBox="0 0 24 24"><path d="M8 5l11 7-11 7z" fill="${colors.navy}"/></svg>`;

// The moving picture behind the welcome screen. A still shows first, stays if the video
// cannot play, and is all there is when the phone asks for less motion. The screen's
// content goes in `children`, between the video and its pause button, so the button is
// never covered.
export function WelcomeVideo({
  enabled,
  url,
  children,
}: {
  enabled: boolean;
  url: string;
  children: ReactNode;
}) {
  const { animate } = useMotion();
  return (
    <View style={styles.page}>
      <Image
        source={POSTER}
        style={StyleSheet.absoluteFill}
        contentFit="cover"
      />
      {enabled && animate ? (
        <Player key={url} url={url}>
          {children}
        </Player>
      ) : (
        children
      )}
    </View>
  );
}

function Player({ url, children }: { url: string; children: ReactNode }) {
  const insets = useSafeAreaInsets();
  // An admin's video that fails falls back to the one inside the app.
  const [failed, setFailed] = useState(false);
  const [paused, setPaused] = useState(false);
  const remote = Boolean(url) && !failed;
  const player = useVideoPlayer(
    remote ? { uri: url, useCaching: true } : BUILT_IN,
    (p) => {
      p.muted = true;
      p.loop = true;
      p.audioMixingMode = "mixWithOthers";
      p.play();
    },
  );
  const { status } = useEvent(player, "statusChange", {
    status: player.status,
  });
  useEffect(() => {
    if (status === "error" && remote) setFailed(true);
  }, [status, remote]);

  // iOS pauses videos in the background and does not always start them again.
  useEffect(() => {
    const listener = AppState.addEventListener("change", (state) => {
      if (state === "active" && !paused) player.play();
    });
    return () => listener.remove();
  }, [player, paused]);

  return (
    <>
      <VideoView
        player={player}
        // Transparent until the first frame, so the still shows through.
        style={[
          StyleSheet.absoluteFill,
          styles.video,
          { opacity: status === "readyToPlay" ? 1 : 0 },
        ]}
        contentFit="cover"
        nativeControls={false}
        surfaceType="textureView"
        accessible={false}
      />
      {children}
      <PressScale
        accessibilityLabel={
          paused ? "Play background video" : "Pause background video"
        }
        hitSlop={8}
        onPress={() => {
          if (paused) player.play();
          else player.pause();
          setPaused(!paused);
        }}
        style={[styles.pause, { top: insets.top + 12 }]}
      >
        <CrossfadeIcon
          second={paused}
          a={<SvgXml xml={PAUSE} width={22} height={22} />}
          b={<SvgXml xml={PLAY} width={22} height={22} />}
        />
      </PressScale>
    </>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, overflow: "hidden" },
  video: { width: "100%", height: "100%" },
  pause: {
    position: "absolute",
    right: 18,
    width: 44,
    height: 44,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#ffffffcc",
  },
});
