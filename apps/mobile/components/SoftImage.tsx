import { colors, useMotion } from "@coverdit/ui";
import { Image, type ImageProps } from "expo-image";
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useConfig } from "../lib/config";

// A picture that sharpens into view. A soft grey shape holds its place until it
// arrives, then it clears from a blur, so nothing pops in. With the admin's
// switch off, or movement off, it is an ordinary picture.
export function SoftImage({ style, onLoad, ...rest }: ImageProps) {
  const { animate, ms } = useMotion();
  const soft = useConfig().config.settings.loading.softPictures && animate;
  const [veil, setVeil] = useState(false);
  const blur = useSharedValue(1);
  const fade = useAnimatedStyle(() => ({ opacity: blur.value }));
  if (!soft) return <Image style={style} onLoad={onLoad} {...rest} />;
  return (
    <View style={[styles.hold, style, styles.clip]}>
      <Image
        {...rest}
        style={StyleSheet.absoluteFill}
        onLoad={(event) => {
          onLoad?.(event);
          setVeil(true);
          blur.value = 1;
          blur.value = withTiming(0, { duration: ms(380) }, (done) => {
            if (done) runOnJS(setVeil)(false);
          });
        }}
      />
      {veil ? (
        <Animated.View
          style={[StyleSheet.absoluteFill, fade]}
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <Image
            source={rest.source}
            contentFit={rest.contentFit}
            style={StyleSheet.absoluteFill}
            blurRadius={18}
          />
        </Animated.View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  hold: { backgroundColor: colors.mist },
  clip: { overflow: "hidden" },
});
