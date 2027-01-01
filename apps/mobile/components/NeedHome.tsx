import type { Merchant, Ticket } from "@coverdit/shared";
import {
  PressScale,
  RiseIn,
  SkeletonHandoff,
  colors,
  radius,
} from "@coverdit/ui";
import * as Location from "expo-location";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import { api } from "../lib/api";
import { useConfig } from "../lib/config";
import { heldFor } from "../lib/format";
import { type Point, milesBetween } from "../lib/places";
import { shared } from "../lib/styles";
import { Art } from "./Art";
import { Brand } from "./Brand";
import { PlaceLogo } from "./PlaceLogo";
import { Screen } from "./Screen";
import { Txt } from "./Txt";

// How many places the home screen lists before "See all places".
const HOME_PLACES = 6;

// Home for someone who is here to find something: what they are holding, then
// the places near them with something waiting. Nothing here is about giving.
export function NeedHome({ name }: { name: string | null }) {
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [places, setPlaces] = useState<Merchant[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [here, setHere] = useState<Point | null>(null);
  const [denied, setDenied] = useState(false);
  const [now, setNow] = useState(Date.now());
  const { suggestionsEnabled } = useConfig().config.settings.business;

  // Each visit, so the counts are right after a claim.
  useFocusEffect(
    useCallback(() => {
      let current = true;
      setNow(Date.now());
      api
        .tickets()
        .then((body) => {
          if (current) setTickets(body.tickets);
        })
        .catch(() => {});
      api
        .merchants()
        .then((body) => {
          if (!current) return;
          setPlaces(body.merchants);
          setFailed(false);
        })
        .catch(() => {
          if (current) setFailed(true);
        });
      return () => {
        current = false;
      };
    }, []),
  );

  // Where the phone is, when it already lets the app know. Asking is a button.
  const locate = useCallback(async (ask: boolean) => {
    try {
      const { granted } = ask
        ? await Location.requestForegroundPermissionsAsync()
        : await Location.getForegroundPermissionsAsync();
      if (!granted) return setDenied(ask);
      const found = ask
        ? await Location.getCurrentPositionAsync({
            accuracy: Location.Accuracy.Balanced,
          })
        : await Location.getLastKnownPositionAsync();
      if (found) {
        setHere({
          latitude: found.coords.latitude,
          longitude: found.coords.longitude,
        });
      }
    } catch {
      // Without a place to measure from, the list is simply not sorted by distance.
    }
  }, []);
  useEffect(() => {
    void locate(false);
  }, [locate]);

  const waiting = useMemo(() => {
    const open = (places ?? []).filter((place) => place.available > 0);
    return here
      ? open.sort((a, b) => milesBetween(here, a) - milesBetween(here, b))
      : open.sort((a, b) => b.available - a.available);
  }, [places, here]);

  return (
    <Screen>
      <RiseIn>
        <Brand size={44} />
        <Txt kind="h1">{name ? `Hi ${name.split(" ")[0]}` : "Welcome"}</Txt>
        <Txt>Here is what neighbors have covered near you.</Txt>
      </RiseIn>

      {tickets.map((ticket) => (
        <RiseIn key={ticket.id} style={styles.ticket}>
          <Art name="receipt" size={44} />
          <View style={shared.grow}>
            <Txt kind="strong" style={shared.white}>
              {ticket.itemName} is held for you
            </Txt>
            <Txt style={shared.white}>
              {ticket.merchantName}. {heldFor(ticket.expiresAt, now)}
            </Txt>
          </View>
          <PressScale
            accessibilityLabel={`Show my ticket for ${ticket.itemName}`}
            onPress={() => router.navigate("/held")}
            style={styles.show}
          >
            <Txt kind="strong">Show</Txt>
          </PressScale>
        </RiseIn>
      ))}

      <Txt kind="h2">Waiting near you</Txt>
      {failed && !places ? (
        <Txt>We couldn't load places. Check your connection.</Txt>
      ) : (
        <SkeletonHandoff loading={places === null} rows={3} rowHeight={84}>
          {waiting.length ? (
            <View style={{ gap: 10 }}>
              {waiting.slice(0, HOME_PLACES).map((place, i) => (
                <RiseIn key={place.id} order={i}>
                  <PressScale
                    accessibilityLabel={`${place.name}. ${place.available} waiting. See what is covered`}
                    onPress={() => router.push(`/wall/${place.id}`)}
                    style={styles.place}
                  >
                    <PlaceLogo place={place} size={52} />
                    <View style={shared.grow}>
                      <Txt kind="strong">{place.name}</Txt>
                      <Txt kind="soft">
                        {place.available} waiting
                        {here
                          ? `. ${milesBetween(here, place).toFixed(1)} miles`
                          : `. ${place.city}`}
                      </Txt>
                      <Txt
                        kind="soft"
                        style={place.openNow ? styles.open : undefined}
                      >
                        {place.openNow
                          ? "Open for pickup now"
                          : "Pickup is closed right now"}
                      </Txt>
                    </View>
                    <Txt kind="h2">›</Txt>
                  </PressScale>
                </RiseIn>
              ))}
            </View>
          ) : (
            <Txt>
              Nothing is waiting right now. Something appears here each time a
              neighbor covers one, so look again soon.
            </Txt>
          )}
        </SkeletonHandoff>
      )}

      {!here ? (
        <PressScale onPress={() => void locate(true)} style={shared.outline}>
          <Txt kind="strong">Show the nearest first</Txt>
        </PressScale>
      ) : null}
      {denied && !here ? (
        <Txt kind="soft" accessibilityLiveRegion="polite">
          Location is off for Coverdit. You can turn it on in your phone's
          settings.
        </Txt>
      ) : null}
      <PressScale
        accessibilityRole="link"
        onPress={() => router.navigate("/map")}
        style={shared.solid}
      >
        <Txt kind="strong" style={shared.white}>
          See all places
        </Txt>
      </PressScale>
      {suggestionsEnabled ? (
        <PressScale
          accessibilityRole="link"
          onPress={() => router.push("/suggest")}
          style={shared.outline}
        >
          <Txt kind="strong">Don't see a place you need? Invite it</Txt>
        </PressScale>
      ) : null}
      <Txt kind="soft">
        Claiming is free. Nobody asks why you need it, and the business is never
        told your reasons.
      </Txt>
    </Screen>
  );
}

const styles = StyleSheet.create({
  ticket: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 14,
    borderRadius: radius,
    backgroundColor: colors.navy,
  },
  show: {
    minHeight: 44,
    paddingHorizontal: 16,
    borderRadius: radius,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.gold,
  },
  place: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 84,
    padding: 12,
    borderRadius: radius,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
  },
  open: { color: colors.link },
});
