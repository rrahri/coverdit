import { Image } from "expo-image";

// The logo: the name with the heart and hand in it, as one picture. `size` is
// a little more than the height of the whole picture, so it stays a modest
// mark above a heading.
export function Brand({ size = 44 }: { size?: number }) {
  return (
    <Image
      source={require("../assets/images/wordmark.png")}
      style={{
        height: size * 0.8,
        aspectRatio: 900 / 270,
        maxWidth: "100%",
        alignSelf: "flex-start",
      }}
      contentFit="contain"
      accessible
      accessibilityRole="header"
      accessibilityLabel="Coverdit"
    />
  );
}
