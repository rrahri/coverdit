import type { Gift } from "@coverdit/shared";
import { PressScale, RiseIn, colors, radius } from "@coverdit/ui";
import { type Href, router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { StyleSheet, View } from "react-native";
import { Art } from "../../components/Art";
import { Brand } from "../../components/Brand";
import { Feed } from "../../components/Feed";
import { NeedHome } from "../../components/NeedHome";
import { Screen } from "../../components/Screen";
import { Txt } from "../../components/Txt";
import { api } from "../../lib/api";
import type { ArtName } from "../../lib/art";
import { useConfig } from "../../lib/config";
import { giftLine, usd } from "../../lib/format";
import { useSession } from "../../lib/session";
import { useSide } from "../../lib/side";

function Door({
  title,
  picture,
  href,
  dark = false,
  need,
}: {
  title: string;
  picture: ArtName;
  href: Href;
  dark?: boolean;
  // Whether this door is for finding something for yourself.
  need: boolean;
}) {
  const { choose } = useSide();
  return (
    <PressScale
      accessibilityLabel={title}
      onPress={() => {
        // Kept on the account of someone signed in, so the app opens on
        // their side from now on.
        void choose(need ? "need" : "give");
        router.navigate(href);
      }}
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

// A row that leads somewhere: a picture, a line of words and an arrow.
function Row({
  title,
  picture,
  onPress,
}: { title: string; picture: ArtName; onPress: () => void }) {
  return (
    <PressScale
      accessibilityLabel={title}
      accessibilityRole="link"
      onPress={onPress}
      style={styles.row}
    >
      <Art name={picture} size={46} />
      <Txt kind="strong" style={styles.grow}>
        {title}
      </Txt>
      <Txt kind="h2">›</Txt>
    </PressScale>
  );
}

// What a signed-in person has given: the total, the latest few, and the way to
// the whole list.
function YourGiving({ gifts }: { gifts: Gift[] | null }) {
  const paid = (gifts ?? []).filter((gift) => gift.status === "paid");
  const total = paid.reduce((sum, gift) => sum + gift.giftCents, 0);
  return (
    <View style={styles.giving}>
      <Txt kind="h2">Your giving</Txt>
      {gifts === null ? (
        <Txt kind="soft">Loading your gifts…</Txt>
      ) : paid.length === 0 ? (
        <Txt kind="soft">
          You have not given yet. Your gifts will show up here.
        </Txt>
      ) : (
        <>
          <Txt>
            You have given {usd(total)} in{" "}
            {paid.length === 1 ? "1 gift" : `${paid.length} gifts`}.
          </Txt>
          {paid.slice(0, HOME_GIFTS).map((gift) => (
            <View key={gift.id} style={styles.gift}>
              <Art name="gift" size={32} />
              <View style={styles.grow}>
                <Txt kind="strong">{giftLine(gift)}</Txt>
                <Txt kind="soft">
                  {new Date(gift.createdAt).toLocaleDateString()}
                </Txt>
              </View>
            </View>
          ))}
        </>
      )}
      <PressScale
        accessibilityRole="link"
        onPress={() => router.navigate(gifts?.length ? "/account" : "/give")}
        style={styles.more}
      >
        <Txt kind="strong" style={{ color: colors.link }}>
          {gifts?.length ? "See all your gifts ›" : "Give something ›"}
        </Txt>
      </PressScale>
    </View>
  );
}

// How many of the latest gifts the home screen lists before "See all".
const HOME_GIFTS = 3;

export default function Home() {
  const { account } = useSession();
  const { config } = useConfig();
  const [gifts, setGifts] = useState<Gift[] | null>(null);
  // Someone who already has a business goes to it; everyone else to the sign-up.
  const hasBusiness = account?.persona === "business";
  // Someone who has given is here to give: finding help is on their You page.
  const { side } = useSide();
  const giver =
    side === "give" ||
    (config.settings.wall.giverFocus &&
      Boolean(gifts?.some((gift) => gift.status === "paid")));

  // Each visit, so a gift just made shows up once Stripe confirms it.
  useFocusEffect(
    useCallback(() => {
      if (!account) return setGifts(null);
      let current = true;
      api
        .gifts()
        .then((body) => {
          if (current) setGifts(body.gifts);
        })
        // Offline: the card says so by staying empty, and the rest still works.
        .catch(() => {
          if (current) setGifts((before) => before ?? []);
        });
      return () => {
        current = false;
      };
    }, [account]),
  );

  if (side === "need") return <NeedHome name={account?.name ?? null} />;
  return (
    <Screen>
      <RiseIn>
        <Brand size={44} />
        <Txt style={{ color: colors.text }}>
          Food, clothes and services, already paid for by a neighbor.
        </Txt>
      </RiseIn>
      <RiseIn order={1} style={styles.doors}>
        {giver ? null : (
          <Door
            dark
            need
            title="I need something"
            picture="offer"
            href="/map"
          />
        )}
        {/* Places first, so a giver can search and filter before choosing. */}
        <Door need={false} title="I want to give" picture="gives" href="/map" />
      </RiseIn>
      {/* What neighbors are covering, right under the way to give. */}
      <RiseIn order={2}>
        <Feed />
      </RiseIn>
      {account ? (
        <RiseIn order={3}>
          <YourGiving gifts={gifts} />
        </RiseIn>
      ) : null}
      <RiseIn order={4} style={styles.rows}>
        {/* A giver is here to give: their business, if any, is on the You page. */}
        {giver ? null : (
          <Row
            title={
              hasBusiness
                ? "Your business"
                : account
                  ? "Add your business"
                  : "I run a business or group"
            }
            picture="shop"
            onPress={() => router.push(hasBusiness ? "/manage" : "/business")}
          />
        )}
        {account && config.settings.business.suggestionsEnabled ? (
          <Row
            title="Recommend a business"
            picture="heart"
            onPress={() => router.push("/suggest")}
          />
        ) : null}
      </RiseIn>
    </Screen>
  );
}

const styles = StyleSheet.create({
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
  rows: { gap: 12 },
  giving: {
    gap: 8,
    padding: 16,
    borderRadius: radius,
    borderWidth: 1.5,
    borderColor: colors.line,
    backgroundColor: colors.white,
  },
  gift: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 52 },
  more: { minHeight: 44, justifyContent: "center", alignSelf: "flex-start" },
});
