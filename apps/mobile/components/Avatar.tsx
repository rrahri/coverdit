import type { Avatar as AvatarMedia } from "@coverdit/shared";
import { colors } from "@coverdit/ui";
import { Image } from "expo-image";
import { VideoView, useVideoPlayer } from "expo-video";
import { StyleSheet, View } from "react-native";
import { mediaUrl } from "../lib/api";
import { Txt } from "./Txt";

// A person's round picture: their photo, their short video playing silently in
// a loop, or their initials when they have neither. With no name at all it is
// a plain heart, for "a neighbor".
export function Avatar({
  avatar,
  initials,
  size = 44,
}: {
  avatar?: AvatarMedia | null;
  initials?: string | null;
  size?: number;
}) {
  const round = { width: size, height: size, borderRadius: size / 2 };
  if (avatar?.kind === "photo") {
    return (
      <Image
        source={{ uri: mediaUrl(avatar.url) }}
        style={[styles.base, round]}
        contentFit="cover"
        transition={150}
        accessibilityIgnoresInvertColors
      />
    );
  }
  if (avatar?.kind === "video") {
    return (
      <View style={[styles.base, round]}>
        <Loop uri={mediaUrl(avatar.url)} />
      </View>
    );
  }
  return (
    <View style={[styles.base, round, !initials && styles.plain]}>
      <Txt
        kind="strong"
        style={{ color: colors.white, fontSize: Math.max(14, size * 0.36) }}
      >
        {initials || "♥"}
      </Txt>
    </View>
  );
}

// A short video with no sound and no controls, going round and round.
function Loop({ uri }: { uri: string }) {
  const player = useVideoPlayer({ uri, useCaching: true }, (made) => {
    made.loop = true;
    made.muted = true;
    made.audioMixingMode = "mixWithOthers";
    made.play();
  });
  return (
    <VideoView
      player={player}
      style={StyleSheet.absoluteFill}
      contentFit="cover"
      nativeControls={false}
      accessible={false}
    />
  );
}

const styles = StyleSheet.create({
  base: {
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.navy,
  },
  plain: { backgroundColor: colors.teal },
});
