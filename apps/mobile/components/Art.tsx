import { SvgXml } from "react-native-svg";
import { ART, type ArtName } from "../lib/art";

// A Main Street picture. Decorative: the words beside it carry the meaning.
export function Art({ name, size = 40 }: { name: ArtName; size?: number }) {
  return (
    <SvgXml
      xml={ART[name]}
      width={size}
      height={size}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    />
  );
}
