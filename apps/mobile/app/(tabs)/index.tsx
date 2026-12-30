import { PressScale, RiseIn, colors, radius } from "@coverdit/ui";
import { type Href, router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { StyleSheet, View } from "react-native";
import { Art } from "../../components/Art";
import { Screen } from "../../components/Screen";
import { Txt } from "../../components/Txt";
import { api } from "../../lib/api";
import type { ArtName } from "../../lib/art";
import { useSession } from "../../lib/session";

function Door({
  title,
  picture,
  href,
  dark = false,
}: { title: string; picture: ArtName; href: Href; dark?: boolean }) {
  return (
    <PressScale
      accessibilityLabel={title}
      onPress={() => router.navigate(href)}
      style={[
        styles.door,
        { backgroundColor: dark ? colors.navy : colors.gold },
      ]}
    >
      <View style={styles.square}>
        <Art name={picture} size={76} />
      </View>
      <Txt kind="h2" style={dark && { color: colors.white }}>
        {title}
      </Txt>
    </PressScale>
  );
}

export default function Home() {
  const { account } = useSession();
  // Someone who already has a business goes to it; everyone else to the sign-up.
  const [hasBusiness, setHasBusiness] = useState(false);
  useFocusEffect(
    useCallback(() => {
      if (!account) return setHasBusiness(false);
      let current = true;
      api
        .myWalls()
        .then((body) => {
          if (current)
            setHasBusiness(body.walls.length + body.pending.length > 0);
        })
        .catch(() => {});
      return () => {
        current = false;
      };
    }, [account]),
  );
  return (
    <Screen>
      <RiseIn>
        <Txt
          style={styles.name}
          accessibilityRole="header"
          accessibilityLabel="Coverdit"
        >
          CoverdIt
        </Txt>
        <Txt style={{ color: colors.text }}>
          Food, clothes and services, already paid for by a neighbor.
        </Txt>
      </RiseIn>
      <RiseIn order={1} style={styles.doors}>
        <Door dark title="I need something" picture="offer" href="/map" />
        <Door title="I want to give" picture="gives" href="/give" />
      </RiseIn>
      <RiseIn order={2}>
        <PressScale
          accessibilityLabel={
            hasBusiness ? "Your business" : "I run a business or group"
          }
          accessibilityRole="link"
          onPress={() => router.push(hasBusiness ? "/manage" : "/business")}
          style={styles.row}
        >
          <Art name="shop" size={46} />
          <Txt kind="strong" style={styles.grow}>
            {hasBusiness ? "Your business" : "I run a business or group"}
          </Txt>
          <Txt kind="h2">›</Txt>
        </PressScale>
      </RiseIn>
    </Screen>
  );
}

const styles = StyleSheet.create({
  name: {
    fontFamily: "ExtraBold",
    fontSize: 44,
    lineHeight: 52,
    letterSpacing: -1.5,
  },
  doors: { flexDirection: "row", gap: 12 },
  door: { flex: 1, borderRadius: radius, padding: 16, gap: 14, minHeight: 190 },
  square: {
    width: 96,
    height: 96,
    borderRadius: 10,
    backgroundColor: colors.white,
    alignItems: "center",
    justifyContent: "center",
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    minHeight: 72,
    paddingHorizontal: 16,
    borderRadius: radius,
    backgroundColor: colors.mist,
  },
  grow: { flex: 1 },
});
