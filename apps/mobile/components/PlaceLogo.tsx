import type { Merchant } from "@coverdit/shared";
import { colors } from "@coverdit/ui";
import { Image } from "expo-image";
import { useState } from "react";
import { mediaUrl } from "../lib/api";
import { categoryArt } from "../lib/places";
import { Art } from "./Art";

// The business's own logo, round, or the drawing for its kind of place.
export function PlaceLogo({
  place,
  size = 64,
}: { place: Merchant; size?: number }) {
  const [broken, setBroken] = useState(false);
  if (!place.logoUrl || broken) {
    return <Art name={categoryArt(place)} size={size} />;
  }
  return (
    <Image
      source={{ uri: mediaUrl(place.logoUrl) }}
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: colors.white,
        borderWidth: 1,
        borderColor: colors.line,
      }}
      contentFit="contain"
      accessibilityLabel={`Logo of ${place.name}`}
      onError={() => setBroken(true)}
    />
  );
}
