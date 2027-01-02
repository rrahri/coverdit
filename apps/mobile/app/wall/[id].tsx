import {
  type HopedItem,
  type Merchant,
  type WallItem,
  type WallResponse,
  interestText,
} from "@coverdit/shared";
import {
  GrowIn,
  PressScale,
  RiseIn,
  SkeletonHandoff,
  colors,
  radius,
} from "@coverdit/ui";
import { Image } from "expo-image";
import * as Location from "expo-location";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import {
  type ComponentRef,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { Art } from "../../components/Art";
import { BackLink } from "../../components/BackLink";
import { ItemMedia } from "../../components/ItemMedia";
import { LoadFailed } from "../../components/LoadFailed";
import { PlaceLogo } from "../../components/PlaceLogo";
import { Screen } from "../../components/Screen";
import { Txt } from "../../components/Txt";
import { ApiError, api, mediaUrl } from "../../lib/api";
import { useConfig } from "../../lib/config";
import { usdShort } from "../../lib/format";
import { markClaimed } from "../../lib/justClaimed";
import { useNeedMode } from "../../lib/needMode";
import {
  type Point,
  categoryArt,
  milesBetween,
  openDirections,
} from "../../lib/places";
import { useSession } from "../../lib/session";
import { useSide } from "../../lib/side";
import { shared } from "../../lib/styles";

const waiting = (count: number) =>
  count === 0 ? "None waiting right now" : `${count} waiting`;

function claimProblem(err: unknown): string {
  switch (err instanceof ApiError ? err.code : "") {
    case "payout_pending":
      return "This is covered, but not ready to claim yet. This place is still setting up how it is paid. Look again soon.";
    case "none_left":
      return "Someone just took the last one.";
    case "holding_too_many":
      return "You are already holding something. Pick it up or give it back first.";
    case "daily_limit":
      return "You have reached today's limit. Try again tomorrow.";
    case "account_needed":
      return "Claiming needs an account right now. Sign in to claim this.";
    case "pickup_closing":
      return "Pickup is about to end for today, so there is no time left to collect this. Come back at one of its pickup times.";
    case "pickup_closed":
      return "This place is not handing items over right now. Come back at one of its pickup times.";
    case "claims_off":
      return "Claiming is switched off right now.";
    case "unreachable":
      return "We couldn't reach Coverdit. Check your connection and try again.";
    default:
      return "That did not work. Try again.";
  }
}

// One place's wall: what it offers and how many of each are covered and waiting.
export default function Wall() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { config } = useConfig();
  const { account, beGuest } = useSession();
  // The item someone signed out has asked for, while they choose how to claim it.
  const [asking, setAsking] = useState<WallItem | null>(null);
  const [wall, setWall] = useState<WallResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const { payments, wall: rules } = config.settings;
  const canGive = payments.enabled && config.stripePublishableKey !== null;

  const load = useCallback(
    () =>
      api
        .wall(id)
        .then((body) => {
          setWall(body);
          setFailed(false);
        })
        .catch(() => setFailed(true)),
    [id],
  );
  // Each visit, so the counts are right after a claim or a gift.
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const claim = async (item: WallItem, asGuest = false) => {
    if (!account && !asGuest) {
      // An account is the usual way. Without one is offered beside it.
      if (!rules.guestClaimsEnabled) return router.push("/welcome");
      return setAsking(item);
    }
    setAsking(null);
    setProblem(null);
    setBusy(item.id);
    try {
      if (!account) await beGuest();
      await api.claim(item.id);
      markClaimed();
      if (side === "need") router.navigate("/held");
      else router.push("/tickets");
    } catch (err) {
      setProblem(claimProblem(err));
      void load();
    } finally {
      setBusy(null);
    }
  };

  // How far away it is, only when the phone already lets the app know where
  // it is. This screen never asks.
  const [here, setHere] = useState<Point | null>(null);
  useEffect(() => {
    let current = true;
    Location.getForegroundPermissionsAsync()
      .then(({ granted }) =>
        granted ? Location.getLastKnownPositionAsync() : null,
      )
      .then((found) => {
        if (current && found) {
          setHere({
            latitude: found.coords.latitude,
            longitude: found.coords.longitude,
          });
        }
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, []);

  // Someone who has given is here to cover. They see "Claim" once they have
  // said "I need something".
  const [hasGiven, setHasGiven] = useState(false);
  useEffect(() => {
    if (!account || !rules.giversCoverOnly) return setHasGiven(false);
    let current = true;
    api
      .gifts()
      .then((body) => {
        if (current) setHasGiven(body.gifts.some((g) => g.status === "paid"));
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [account, rules.giversCoverOnly]);
  const needMode = useNeedMode();
  // The side someone chose and kept on their account decides first: giving
  // shows only Cover, and finding something shows only Claim and no prices.
  const { side } = useSide();
  const coverOnly =
    side === "give" ||
    (side === null && rules.giversCoverOnly && hasGiven && !needMode);

  // The item the buttons act on: the one showing in the carousel. Items with
  // no price yet come after the rest, and are asked about, not claimed.
  const [at, setAt] = useState(0);
  const items = wall?.items ?? [];
  const hoped = wall?.hoped ?? [];
  const pages = [...items, ...hoped];
  const index = Math.min(at, pages.length - 1);
  const item = items[index] ?? null;
  const hope = item ? null : (hoped[index - items.length] ?? null);

  // "Ask for the price": signed in, or as this phone with no account.
  const ask = async (one: HopedItem) => {
    setProblem(null);
    setBusy(one.id);
    try {
      if (!account) {
        if (!rules.itemInterestGuests) return router.push("/welcome");
        await beGuest();
      }
      const now = await (one.mine
        ? api.unwantItem(one.id)
        : api.wantItem(one.id));
      setWall(
        (was) =>
          was && {
            ...was,
            hoped: was.hoped.map((each) =>
              each.id === one.id ? { ...each, ...now } : each,
            ),
          },
      );
    } catch {
      setProblem("That did not save. Please try again.");
    } finally {
      setBusy(null);
    }
  };
  const canClaim = rules.claimsEnabled && !coverOnly;
  const canCover =
    item !== null &&
    side !== "need" &&
    canGive &&
    item.active &&
    item.priceCents > 0 &&
    item.coverLeftToday !== 0;

  const place = wall?.merchant;
  const pickupTimes = wall?.pickup.lines.length ? (
    <View style={shared.notice}>
      <View style={shared.grow}>
        <Txt kind="strong">
          {!wall.pickup.openNow
            ? "Pickup is closed right now"
            : !wall.pickup.claimableNow
              ? `Pickup ends at ${wall.pickup.closesClock} today, too soon to claim now`
              : wall.pickup.closesClock
                ? `Pickup: today until ${wall.pickup.closesClock}`
                : "Pickup"}
        </Txt>
        {wall.pickup.lines.map((line) => (
          <Txt key={line}>{line}</Txt>
        ))}
        {wall.pickup.note ? <Txt kind="soft">{wall.pickup.note}</Txt> : null}
      </View>
    </View>
  ) : null;
  return (
    <Screen>
      <BackLink home="/map" />
      {failed && !wall ? (
        <LoadFailed
          message="We couldn't load this wall. Check your connection."
          onRetry={() => void load()}
        />
      ) : null}
      {place ? (
        <GrowIn style={shared.row}>
          <PlaceLogo place={place} />
          <View style={shared.grow}>
            <Txt kind="h1">{place.name}</Txt>
            <Txt kind="soft">
              {here
                ? `${milesText(milesBetween(here, place))} away`
                : `${place.city}, ${place.state}`}
            </Txt>
          </View>
        </GrowIn>
      ) : null}

      {/* When to collect matters most to someone about to claim. */}
      {side === "need" ? pickupTimes : null}
      {failed && !wall ? null : (
        <SkeletonHandoff loading={wall === null} rows={1} rowHeight={320}>
          {item || hope ? (
            <View style={{ gap: 12 }}>
              <Carousel items={pages} at={index} onChange={setAt} />
              {hope ? (
                <>
                  <View>
                    <Txt kind="h2">{hope.name}</Txt>
                    {hope.description ? (
                      <Txt kind="soft">{hope.description}</Txt>
                    ) : null}
                    <Txt kind="soft">
                      {hope.interested > 0
                        ? interestText(hope.interested)
                        : "No price yet"}
                    </Txt>
                  </View>
                  {problem ? (
                    <Txt
                      style={shared.error}
                      accessibilityLiveRegion="assertive"
                    >
                      {problem}
                    </Txt>
                  ) : null}
                  <PressScale
                    accessibilityRole="button"
                    accessibilityState={{ selected: hope.mine }}
                    disabled={busy !== null}
                    onPress={() => void ask(hope)}
                    style={[
                      hope.mine ? shared.outline : shared.solid,
                      busy === hope.id && shared.off,
                    ]}
                  >
                    <Txt
                      kind="strong"
                      style={hope.mine ? undefined : shared.white}
                    >
                      {hope.mine
                        ? "You asked. Take it back"
                        : "Ask for the price"}
                    </Txt>
                  </PressScale>
                  <Txt kind="soft">
                    This place has not set a price for this yet. Ask, and we let
                    the business know people want to cover it. No money is
                    taken.
                  </Txt>
                </>
              ) : null}
              {item ? (
                <>
                  <View style={shared.row}>
                    <View style={shared.grow}>
                      <Txt kind="h2">{item.name}</Txt>
                      {item.description ? (
                        <Txt kind="soft">{item.description}</Txt>
                      ) : null}
                      <Txt kind="soft">
                        {item.available === 0 && item.heldForPayout > 0
                          ? `${item.heldForPayout} covered. Available soon, once this place has set up how it is paid.`
                          : waiting(item.available)}
                      </Txt>
                    </View>
                    {side === "need" ? null : (
                      <Txt kind="h2">
                        {item.priceCents ? usdShort(item.priceCents) : "Free"}
                      </Txt>
                    )}
                  </View>
                  {problem ? (
                    <Txt
                      style={shared.error}
                      accessibilityLiveRegion="assertive"
                    >
                      {problem}
                    </Txt>
                  ) : null}
                  <View style={shared.row}>
                    {canClaim ? (
                      <PressScale
                        accessibilityLabel={`Claim ${item.name}`}
                        disabled={item.available === 0 || busy !== null}
                        onPress={() => void claim(item)}
                        style={[
                          shared.solid,
                          shared.grow,
                          item.available === 0 && shared.off,
                        ]}
                      >
                        <Txt kind="strong" style={shared.white}>
                          {busy === item.id
                            ? "Holding it…"
                            : item.available === 0 && item.heldForPayout > 0
                              ? "Available soon"
                              : "Claim one"}
                        </Txt>
                      </PressScale>
                    ) : null}
                    {canCover ? (
                      <PressScale
                        accessibilityLabel={`Cover ${item.name} for someone`}
                        onPress={() =>
                          router.navigate({
                            pathname: "/give",
                            params: { item: item.id, place: id },
                          })
                        }
                        style={[shared.gold, shared.grow]}
                      >
                        <Txt kind="strong">Cover one</Txt>
                      </PressScale>
                    ) : null}
                  </View>
                  {canClaim ? (
                    <Txt kind="soft">
                      Claiming holds one for you for{" "}
                      {holdText(rules.holdMinutes)}. Show the code on your
                      ticket at the counter. Nobody asks why you need it.
                    </Txt>
                  ) : null}
                </>
              ) : null}
            </View>
          ) : (
            <Txt>
              Nothing is on this wall yet. Items appear here when the place adds
              them.
            </Txt>
          )}
        </SkeletonHandoff>
      )}

      {asking ? (
        <RiseIn style={shared.card}>
          <Txt kind="h2">Claim {asking.name}</Txt>
          <Txt>
            With an account your claims follow you to any phone, and items are
            held for longer.
          </Txt>
          <PressScale
            accessibilityRole="button"
            onPress={() => router.push("/welcome")}
            style={shared.solid}
          >
            <Txt kind="strong" style={shared.white}>
              Sign in or create an account
            </Txt>
          </PressScale>
          <PressScale
            accessibilityRole="button"
            onPress={() => void claim(asking, true)}
            style={shared.outline}
          >
            <Txt kind="strong">Claim without an account</Txt>
          </PressScale>
          <Txt kind="soft">
            Without an account it is held for {rules.guestHoldMinutes} minutes,
            on this phone only.
          </Txt>
          <PressScale
            accessibilityRole="button"
            onPress={() => setAsking(null)}
            style={{ minHeight: 44, justifyContent: "center" }}
          >
            <Txt kind="strong">Not now</Txt>
          </PressScale>
        </RiseIn>
      ) : null}

      {side === "need" ? null : pickupTimes}
      {place ? (
        <View style={{ gap: 8 }}>
          <Txt kind="h2">About {place.name}</Txt>
          {place.description ? <Txt>{place.description}</Txt> : null}
          <Txt kind="soft">
            {place.address}, {place.city}, {place.state}
          </Txt>
          <PressScale
            accessibilityLabel={`Directions to ${place.name}`}
            onPress={() => void openDirections(place).catch(() => {})}
            style={shared.outline}
          >
            <Txt kind="strong">Directions</Txt>
          </PressScale>
        </View>
      ) : null}
    </Screen>
  );
}

const milesText = (miles: number) =>
  miles < 0.1
    ? "Less than 0.1 miles"
    : `${miles < 10 ? miles.toFixed(1) : Math.round(miles)} ${miles < 1.05 && miles >= 0.95 ? "mile" : "miles"}`;

type Page = Pick<WallItem, "id" | "name" | "media">;
// The items, one at a time, swiped sideways. It goes round: after the last
// comes the first again, and before the first the last. One item does not move.
function Carousel({
  items,
  at,
  onChange,
}: {
  // Only what the picture needs, so an item with no price fits too.
  items: Pick<WallItem, "id" | "name" | "media">[];
  at: number;
  onChange: (index: number) => void;
}) {
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);
  const [width, setWidth] = useState(0);
  const many = items.length > 1;
  // A copy of the last item goes before the first, and of the first after
  // the last, so a swipe past either end lands somewhere real.
  const pages = many
    ? [items[items.length - 1] as Page, ...items, items[0] as Page]
    : items;
  // Start on the first real page once the width is known.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when the size or the list changes
  useEffect(() => {
    if (many && width > 0) {
      scroller.current?.scrollTo({ x: width * (at + 1), animated: false });
    }
  }, [width, many, items.length]);

  const settle = (x: number) => {
    if (!many || width === 0) return;
    const page = Math.round(x / width);
    // On a copy: jump, without moving, to the real one it stands for.
    const real = page === 0 ? items.length : page > items.length ? 1 : page;
    if (real !== page) {
      scroller.current?.scrollTo({ x: width * real, animated: false });
    }
    onChange(real - 1);
  };

  return (
    <View
      style={{ gap: 10 }}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
    >
      <ScrollView
        ref={scroller}
        horizontal
        pagingEnabled
        scrollEnabled={many}
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={(event) =>
          settle(event.nativeEvent.contentOffset.x)
        }
        accessibilityLabel={
          many
            ? `Item ${at + 1} of ${items.length}. Swipe for the next one.`
            : undefined
        }
      >
        {pages.map((one, index) => (
          <View
            // A copy shares its item's id, so the place in the row is the key.
            // biome-ignore lint/suspicious/noArrayIndexKey: the row never reorders
            key={index}
            style={{ width: width || undefined }}
          >
            {one.media ? (
              <ItemMedia media={one.media} name={one.name} />
            ) : (
              <View style={styles.blank}>
                <Art name="gift" size={96} />
              </View>
            )}
          </View>
        ))}
      </ScrollView>
      {many ? (
        <View style={styles.dots} accessible={false}>
          {items.map((one, index) => (
            <View
              key={one.id}
              style={[styles.dot, index === at && styles.dotOn]}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  blank: {
    height: 240,
    borderRadius: radius,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.mist,
  },
  dots: { flexDirection: "row", justifyContent: "center", gap: 8 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.line },
  dotOn: { backgroundColor: colors.navy },
});

function holdText(minutes: number): string {
  if (minutes < 60) return `${minutes} minutes`;
  const hours = minutes / 60;
  return Number.isInteger(hours)
    ? `${hours} ${hours === 1 ? "hour" : "hours"}`
    : `${minutes} minutes`;
}
