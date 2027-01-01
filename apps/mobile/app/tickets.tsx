import { type PickedUp, type Ticket, storeLabel } from "@coverdit/shared";
import {
  PressScale,
  PulseConfirm,
  RiseIn,
  SkeletonHandoff,
  colors,
} from "@coverdit/ui";
import { Image } from "expo-image";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { TicketApproval } from "../components/Approval";
import { BackLink } from "../components/BackLink";
import { LoadFailed } from "../components/LoadFailed";
import { Screen } from "../components/Screen";
import { PickedUpList, PickupTime } from "../components/TicketExtras";
import { Txt } from "../components/Txt";
import { api, mediaUrl } from "../lib/api";
import { useConfig } from "../lib/config";
import { heldFor as timeLeft } from "../lib/format";
import { takeClaimed } from "../lib/justClaimed";
import { openDirections } from "../lib/places";
import { useSession } from "../lib/session";
import { shared } from "../lib/styles";

// What the person is holding: a code to show at the counter, and how long it lasts.
export default function Tickets() {
  return <TicketsScreen />;
}

// `tab` when it is one of the bottom tabs, which has nothing to go back to.
export function TicketsScreen({ tab = false }: { tab?: boolean }) {
  const { account, guest } = useSession();
  // Someone who claimed without an account has tickets too.
  const known = Boolean(account) || guest;
  const [tickets, setTickets] = useState<Ticket[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const rules = useConfig().config.settings.wall;

  const [pickedUp, setPickedUp] = useState<PickedUp[]>([]);
  // Arriving straight from a claim, the tickets swell once to mark it.
  const [claimed, setClaimed] = useState(false);
  useFocusEffect(
    useCallback(() => {
      if (!takeClaimed()) return;
      setClaimed(true);
      const after = setTimeout(() => setClaimed(false), 1500);
      return () => clearTimeout(after);
    }, []),
  );
  const signedIn = Boolean(account);
  const loadPickedUp = useCallback(() => {
    if (!signedIn || !rules.thanksEnabled) return setPickedUp([]);
    api
      .pickedUp()
      .then((body) => setPickedUp(body.pickedUp))
      .catch(() => {});
  }, [signedIn, rules.thanksEnabled]);
  useFocusEffect(loadPickedUp);

  const load = useCallback(() => {
    if (!known) return;
    api
      .tickets()
      .then((body) => {
        setTickets(body.tickets);
        setFailed(false);
      })
      .catch(() => setFailed(true));
  }, [known]);
  useFocusEffect(load);
  // The countdown, and a fresh list when a hold may have run out or been handed over.
  useEffect(() => {
    const tick = setInterval(() => {
      setNow(Date.now());
      load();
    }, 30_000);
    return () => clearInterval(tick);
  }, [load]);

  const giveBack = async (ticket: Ticket) => {
    setProblem(null);
    try {
      await api.giveBack(ticket.id);
    } catch {
      setProblem("That did not work. Try again.");
    }
    load();
  };

  if (!known) {
    return (
      <Screen>
        {tab ? null : <BackLink home="/account" />}
        <Txt kind="h1">Your tickets</Txt>
        <Txt>Sign in to claim something and see your ticket here.</Txt>
        <PressScale
          onPress={() => router.push("/welcome")}
          style={shared.solid}
        >
          <Txt kind="strong" style={shared.white}>
            Sign in
          </Txt>
        </PressScale>
      </Screen>
    );
  }
  return (
    <Screen>
      {tab ? null : <BackLink home="/account" />}
      <Txt kind="h1">Your tickets</Txt>
      {problem ? <Txt style={shared.error}>{problem}</Txt> : null}
      {failed && !tickets ? (
        <LoadFailed
          message="We couldn't load your tickets. Check your connection."
          onRetry={load}
        />
      ) : (
        <SkeletonHandoff loading={tickets === null} rows={1} rowHeight={220}>
          {tickets?.length ? (
            <PulseConfirm on={claimed} atStart style={{ gap: 14 }}>
              {tickets.map((ticket, i) => (
                <RiseIn key={ticket.id} order={i} style={shared.card}>
                  <View style={styles.place}>
                    {ticket.logoUrl ? (
                      <Image
                        source={{ uri: mediaUrl(ticket.logoUrl) }}
                        style={styles.logo}
                        contentFit="contain"
                        accessibilityLabel={`Logo of ${ticket.merchantName}`}
                      />
                    ) : null}
                    <Txt kind="h2" style={styles.centre}>
                      {ticket.merchantName}
                    </Txt>
                    {storeLabel(ticket.storeNumber) ? (
                      <Txt kind="strong" style={styles.store}>
                        {storeLabel(ticket.storeNumber)}
                      </Txt>
                    ) : null}
                  </View>
                  <Txt kind="h2">{ticket.itemName}</Txt>
                  <Txt kind="soft">
                    {ticket.address}, {ticket.city}
                  </Txt>
                  <View
                    style={styles.code}
                    accessible
                    accessibilityLabel={`Your code is ${ticket.code.split("").join(" ")}`}
                  >
                    {rules.scanEnabled ? (
                      <Image
                        source={{ uri: mediaUrl(`/qr/${ticket.code}`) }}
                        style={styles.qr}
                        contentFit="contain"
                        accessible={false}
                      />
                    ) : null}
                    <Txt style={styles.letters}>{ticket.code}</Txt>
                  </View>
                  <Txt kind="strong">{timeLeft(ticket.expiresAt, now)}</Txt>
                  <TicketApproval ticket={ticket} onChanged={load} />
                  <PickupTime ticket={ticket} now={now} onSaved={load} />
                  <Txt kind="soft">
                    Show this at the counter. After the time is up it goes back
                    on the wall for someone else.
                  </Txt>
                  <View style={shared.row}>
                    <PressScale
                      onPress={() =>
                        void openDirections(ticket).catch(() => {})
                      }
                      style={[shared.solid, shared.grow]}
                    >
                      <Txt kind="strong" style={shared.white}>
                        Directions
                      </Txt>
                    </PressScale>
                    <PressScale
                      accessibilityLabel={`Give back ${ticket.itemName}`}
                      onPress={() => void giveBack(ticket)}
                      style={[shared.outline, shared.grow]}
                    >
                      <Txt kind="strong">Give it back</Txt>
                    </PressScale>
                  </View>
                </RiseIn>
              ))}
            </PulseConfirm>
          ) : (
            <>
              <Txt>
                You are not holding anything. Find a place under Places and
                claim what you need from its wall.
              </Txt>
              <PressScale
                onPress={() => router.navigate("/map")}
                style={shared.solid}
              >
                <Txt kind="strong" style={shared.white}>
                  See places
                </Txt>
              </PressScale>
            </>
          )}
        </SkeletonHandoff>
      )}
      <PickedUpList pickedUp={pickedUp} onSaid={loadPickedUp} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  code: {
    paddingVertical: 18,
    borderRadius: 12,
    alignItems: "center",
    gap: 12,
    backgroundColor: colors.sky,
  },
  place: { alignItems: "center", gap: 6 },
  centre: { textAlign: "center" },
  logo: { width: 88, height: 88, borderRadius: 12, backgroundColor: "#fff" },
  store: {
    overflow: "hidden",
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 999,
    color: colors.white,
    backgroundColor: colors.navy,
  },
  qr: { width: 200, height: 200, borderRadius: 12, backgroundColor: "#fff" },
  letters: {
    fontFamily: "ExtraBold",
    fontSize: 44,
    lineHeight: 52,
    letterSpacing: 8,
    color: colors.navy,
  },
});
