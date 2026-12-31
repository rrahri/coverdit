import { Image } from "expo-image";
import { mediaUrl } from "../lib/api";
import { useConfig } from "../lib/config";

const BUILT_IN = require("../assets/images/wordmark.png");

// The logo: the name with the heart and hand in it, as one picture. `size` is
// a little more than the height of the whole picture, so it stays a modest
// mark above a heading. An admin can upload another, which is shown in the same
// space once it has loaded; until then, and offline, the built-in one shows.
export function Brand({ size = 44 }: { size?: number }) {
  const { brandLogoUrl } = useConfig().config;
  return (
    <Image
      source={brandLogoUrl ? { uri: mediaUrl(brandLogoUrl) } : BUILT_IN}
      placeholder={brandLogoUrl ? BUILT_IN : null}
      placeholderContentFit="contain"
      style={{
        height: size * 0.8,
        aspectRatio: 900 / 270,
        maxWidth: "100%",
        alignSelf: "flex-start",
      }}
      contentFit="contain"
      contentPosition="left"
      accessible
      accessibilityRole="header"
      accessibilityLabel="Coverdit"
    />
  );
}
