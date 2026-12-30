import type { WallItemMedia } from "@coverdit/shared";
import { colors, radius } from "@coverdit/ui";
import { Image } from "expo-image";
import { VideoView, useVideoPlayer } from "expo-video";
import { StyleSheet, View } from "react-native";
import { mediaUrl, privateImage } from "../lib/api";
import { useConfig } from "../lib/config";

// The photo or short video a business added to an item, so nobody has to read to
// know what it is. `small` is a square thumbnail, for a row in a list; photos only.
export function ItemMedia({
  media,
  name,
  small = false,
  own = false,
}: {
  media: WallItemMedia | null;
  name: string;
  small?: boolean;
  // The business looking at its own item: the file is fetched with its session.
  own?: boolean;
}) {
  if (!media) return null;
  const source = own ? privateImage(media.url) : { uri: mediaUrl(media.url) };
  if (media.kind === "video") {
    return small ? null : <ItemVideo source={source} name={name} />;
  }
  return (
    <Image
      source={source}
      style={small ? styles.small : styles.large}
      contentFit="cover"
      transition={150}
      accessibilityLabel={`Photo of ${name}`}
    />
  );
}

function ItemVideo({
  source,
  name,
}: {
  source: { uri: string; headers?: Record<string, string> };
  name: string;
}) {
  const { config } = useConfig();
  const autoplay = config.settings.wall.videoAutoplay;
  // A file that needs the session is not kept on the phone.
  const player = useVideoPlayer(
    { ...source, useCaching: !source.headers },
    (p) => {
      p.loop = true;
      // Silent until the person turns the sound on with the player's own button.
      p.muted = true;
      p.audioMixingMode = "mixWithOthers";
      if (autoplay) p.play();
    },
  );
  return (
    <View
      style={styles.large}
      accessible
      accessibilityLabel={`Video of ${name}`}
    >
      <VideoView
        player={player}
        style={StyleSheet.absoluteFill}
        contentFit="cover"
        nativeControls
      />
    </View>
  );
}

const styles = StyleSheet.create({
  large: {
    width: "100%",
    aspectRatio: 4 / 3,
    borderRadius: radius,
    overflow: "hidden",
    backgroundColor: colors.mist,
  },
  small: {
    width: 64,
    height: 64,
    borderRadius: 10,
    backgroundColor: colors.mist,
  },
});
