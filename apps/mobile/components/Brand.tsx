import { Image } from "expo-image";
import { StyleSheet, View } from "react-native";
import { Txt } from "./Txt";

// The logo above the name, as one piece. The name is text for now; an image of
// it can take the text's place here and every screen follows.
export function Brand({ size = 44 }: { size?: number }) {
  return (
    <View
      style={styles.brand}
      accessible
      accessibilityRole="header"
      accessibilityLabel="Coverdit"
    >
      <Image
        source={require("../assets/images/logo.png")}
        style={{ height: size * 1.9, aspectRatio: 480 / 392 }}
        contentFit="contain"
      />
      <Txt
        style={{
          fontFamily: "ExtraBold",
          fontSize: size,
          lineHeight: size + 8,
          letterSpacing: -size / 29,
        }}
      >
        CoverdIt
      </Txt>
    </View>
  );
}

const styles = StyleSheet.create({
  brand: { alignItems: "center", alignSelf: "flex-start", gap: 2 },
});
