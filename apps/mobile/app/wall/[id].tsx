import type { WallItem, WallResponse } from "@coverdit/shared";
import { PressScale, RiseIn, SkeletonHandoff } from "@coverdit/ui";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";
import { Art } from "../../components/Art";
import { BackLink } from "../../components/BackLink";
import { ItemMedia } from "../../components/ItemMedia";
import { Screen } from "../../components/Screen";
import { Txt } from "../../components/Txt";
import { ApiError, api } from "../../lib/api";
import { useConfig } from "../../lib/config";
import { usdShort } from "../../lib/format";
import { categoryArt, openDirections } from "../../lib/places";
import { useSession } from "../../lib/session";
import { shared } from "../../lib/styles";

const waiting = (count: number) =>
  count === 0 ? "None waiting right now" : `${count} waiting`;

function claimProblem(err: unknown): string {
  switch (err instanceof ApiError ? err.code : "") {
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
      router.push("/tickets");
    } catch (err) {
      setProblem(claimProblem(err));
      void load();
    } finally {
      setBusy(null);
    }
  };

  const place = wall?.merchant;
  return (
    <Screen>
      <BackLink home="/map" />
      {failed && !wall ? (
        <>
          <Txt>We couldn't load this wall. Check your connection.</Txt>
          <PressScale onPress={() => void load()} style={shared.outline}>
            <Txt kind="strong">Try again</Txt>
          </PressScale>
        </>
      ) : null}
      {place ? (
        <RiseIn style={shared.row}>
          <Art name={categoryArt(place)} size={56} />
          <View style={shared.grow}>
            <Txt kind="h1">{place.name}</Txt>
            <Txt kind="soft">
              {place.address}, {place.city}
            </Txt>
          </View>
        </RiseIn>
      ) : null}
      {place?.description ? <Txt>{place.description}</Txt> : null}
      {wall?.pickup.lines.length ? (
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
            {wall.pickup.note ? (
              <Txt kind="soft">{wall.pickup.note}</Txt>
            ) : null}
          </View>
        </View>
      ) : null}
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
      {place ? (
        <PressScale
          accessibilityLabel={`Directions to ${place.name}`}
          onPress={() => void openDirections(place).catch(() => {})}
          style={shared.outline}
        >
          <Txt kind="strong">Directions</Txt>
        </PressScale>
      ) : null}

      {failed && !wall ? null : (
        <>
          <Txt kind="h2">On the wall</Txt>
          {problem ? (
            <Txt style={shared.error} accessibilityLiveRegion="assertive">
              {problem}
            </Txt>
          ) : null}
          <SkeletonHandoff loading={wall === null} rows={3} rowHeight={120}>
            {wall?.items.length ? (
              <View style={{ gap: 12 }}>
                {wall.items.map((item, i) => (
                  <RiseIn key={item.id} order={i} style={shared.card}>
                    <ItemMedia media={item.media} name={item.name} />
                    <View style={shared.row}>
                      <View style={shared.grow}>
                        <Txt kind="strong">{item.name}</Txt>
                        {item.description ? (
                          <Txt kind="soft">{item.description}</Txt>
                        ) : null}
                        <Txt kind="soft">{waiting(item.available)}</Txt>
                      </View>
                      <Txt kind="h2">
                        {item.priceCents ? usdShort(item.priceCents) : "Free"}
                      </Txt>
                    </View>
                    <View style={shared.row}>
                      {rules.claimsEnabled ? (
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
                            {busy === item.id ? "Holding it…" : "Claim one"}
                          </Txt>
                        </PressScale>
                      ) : null}
                      {canGive &&
                      item.active &&
                      item.priceCents > 0 &&
                      item.coverLeftToday !== 0 ? (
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
                  </RiseIn>
                ))}
              </View>
            ) : (
              <Txt>
                Nothing is on this wall yet. Items appear here when the place
                adds them.
              </Txt>
            )}
          </SkeletonHandoff>
          {wall?.items.length && rules.claimsEnabled ? (
            <Txt kind="soft">
              Claiming holds one for you for {holdText(rules.holdMinutes)}. Show
              the code on your ticket at the counter. Nobody asks why you need
              it.
            </Txt>
          ) : null}
        </>
      )}
    </Screen>
  );
}

function holdText(minutes: number): string {
  if (minutes < 60) return `${minutes} minutes`;
  const hours = minutes / 60;
  return Number.isInteger(hours)
    ? `${hours} ${hours === 1 ? "hour" : "hours"}`
    : `${minutes} minutes`;
}
