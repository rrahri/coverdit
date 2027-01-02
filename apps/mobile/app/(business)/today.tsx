import { RiseIn } from "@coverdit/ui";
import { useState } from "react";
import { View } from "react-native";
import { Note, Waiting, useRun } from "../../components/BusinessParts";
import { BusinessScreen, NoBusiness } from "../../components/BusinessScreen";
import {
  HandOverSheet,
  HandedOver,
  HoldCard,
  NothingHeld,
  ScanBar,
  TodayHeader,
  useNow,
} from "../../components/Today";
import { Txt } from "../../components/Txt";
import { useBusiness } from "../../lib/business";
import { shared } from "../../lib/styles";

// The counter. What people claimed fills the screen, soonest first, each with
// its picture, when they are coming and who it is for; one button scans a
// ticket to hand it over. For a business still waiting for approval, where it
// stands. The logo, first steps and store number are on the You tab.
const heldText = (count: number) =>
  count === 1
    ? "1 covered item cannot be claimed yet."
    : `${count} covered items cannot be claimed yet.`;

export default function Today() {
  const { pending, wall, reload } = useBusiness();
  const now = useNow();
  const { note, setNote, run } = useRun(reload);
  const [scanning, setScanning] = useState(false);
  const waiting = pending.map((business) => (
    <Waiting key={business.id} business={business} reload={reload} />
  ));
  const open = () => {
    setNote(null);
    setScanning(true);
  };
  return (
    <View style={{ flex: 1 }}>
      <BusinessScreen
        title="Today"
        bare
        form
        empty={
          waiting.length ? (
            <View style={{ gap: 14 }}>{waiting}</View>
          ) : (
            <NoBusiness />
          )
        }
      >
        {(shown) => {
          // Whoever is due first is on top.
          const holds = [...shown.holds].sort(
            (a, b) =>
              new Date(a.pickupAt ?? a.expiresAt).getTime() -
              new Date(b.pickupAt ?? b.expiresAt).getTime(),
          );
          return (
            <RiseIn style={{ gap: 14 }}>
              <TodayHeader wall={shown} reload={reload} />
              {shown.live ? null : (
                <View style={shared.notice}>
                  <Txt style={shared.grow}>
                    {shown.can.items
                      ? "This wall is not public yet. You can get it ready now: add what you offer and when people can pick up. People will see it once Coverdit has approved the business."
                      : "This wall is not public yet. People will see it once Coverdit has approved the business."}
                  </Txt>
                </View>
              )}
              {shown.heldForPayout > 0 ? (
                <View style={shared.notice}>
                  <Txt style={shared.grow}>
                    {heldText(shown.heldForPayout)}{" "}
                    {shown.can.payments
                      ? "Add your payout account on the Money tab so neighbors can claim them and you are paid."
                      : "An admin of the business adds its payout account on the Money tab."}
                  </Txt>
                </View>
              ) : null}
              <Note note={note} />
              {holds.length ? (
                holds.map((hold) => (
                  <HoldCard
                    key={hold.id}
                    wall={shown}
                    hold={hold}
                    now={now}
                    run={run}
                    onHandOver={open}
                  />
                ))
              ) : (
                <NothingHeld wall={shown} />
              )}
              <HandedOver wall={shown} />
              {waiting}
            </RiseIn>
          );
        }}
      </BusinessScreen>
      {wall ? (
        <>
          <ScanBar onPress={open} />
          <HandOverSheet
            wall={wall}
            open={scanning}
            onClose={() => setScanning(false)}
            onDone={(itemName) => {
              setScanning(false);
              setNote({
                text: `Handed over: ${itemName}. Marked as given.`,
                bad: false,
              });
              void reload();
            }}
          />
        </>
      ) : null}
    </View>
  );
}
