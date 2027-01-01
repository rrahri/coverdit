import {
  type PickedUp,
  THANKS,
  type ThanksInput,
  type ThanksKey,
  type Ticket,
} from "@coverdit/shared";
import {
  FillUp,
  PressScale,
  PulseConfirm,
  RiseIn,
  colors,
  radius,
} from "@coverdit/ui";
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { api } from "../lib/api";
import { useConfig } from "../lib/config";
import { shared } from "../lib/styles";
import { Art } from "./Art";
import { Txt } from "./Txt";

const QUARTER = 15 * 60_000;
// How many times to choose from are shown at once.
const TIMES_SHOWN = 8;

const clock = (when: number | string) =>
  new Date(when).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });

// The times someone may say they will collect an item: every quarter hour
// from now until the latest the ticket allows, thinned out when there are many.
export function pickupTimes(now: number, until: string): number[] {
  const last = new Date(until).getTime();
  const all: number[] = [];
  for (let at = Math.ceil(now / QUARTER) * QUARTER; at <= last; at += QUARTER) {
    all.push(at);
  }
  const step = Math.ceil(all.length / TIMES_SHOWN);
  return all.filter((_, index) => index % step === 0);
}

// "When will you pick it up?" on a ticket, so the business can plan. The item
// is then held until that time and a little after.
export function PickupTime({
  ticket,
  now,
  onSaved,
}: { ticket: Ticket; now: number; onSaved: () => void }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  if (!ticket.pickupUntil) return null;
  const times = pickupTimes(now, ticket.pickupUntil);
  const chosen = ticket.pickupAt ? new Date(ticket.pickupAt).getTime() : null;
  if (!times.length && chosen === null) return null;

  const choose = async (at: number) => {
    setBusy(true);
    setProblem(null);
    try {
      await api.setPickupTime(ticket.id, new Date(at).toISOString());
      onSaved();
    } catch {
      setProblem("That time did not save. Try another.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.block}>
      <Txt kind="strong">
        {chosen === null
          ? "When will you pick it up?"
          : `You said around ${clock(chosen)}`}
      </Txt>
      <Txt kind="soft" accessibilityLiveRegion="polite">
        {chosen === null
          ? "Choose a time and it is held for you until then. The business is told when, never who."
          : "The business has been told. Choose another time to change it."}
      </Txt>
      <View style={styles.chips}>
        {times.map((at) => (
          <PulseConfirm key={at} on={at === chosen}>
            <PressScale
              accessibilityRole="button"
              accessibilityLabel={`Pick up around ${clock(at)}`}
              accessibilityState={{ selected: at === chosen }}
              disabled={busy}
              onPress={() => void choose(at)}
              style={[styles.chip, at === chosen && styles.chipOn]}
            >
              <Txt kind="strong" style={at === chosen && shared.white}>
                {clock(at)}
              </Txt>
            </PressScale>
          </PulseConfirm>
        ))}
      </View>
      {problem ? <Txt style={shared.error}>{problem}</Txt> : null}
    </View>
  );
}

const KEYS = Object.keys(THANKS) as ThanksKey[];

// What the person picked up lately, each with a way to say thank you to the
// business and to the neighbor who covered it. Ready-made words only, and
// nobody is told who sent them.
export function PickedUpList({
  pickedUp,
  onSaid,
}: { pickedUp: PickedUp[]; onSaid: () => void }) {
  // Which thank-you is being chosen: the item and who it is for.
  const [open, setOpen] = useState<{
    id: string;
    to: ThanksInput["to"];
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // The thank-you sent a moment ago, whose heart fills.
  const [justSaid, setJustSaid] = useState<string | null>(null);
  // A thank-you shown as sent before the server has answered.
  const [sending, setSending] = useState<Record<string, ThanksKey>>({});
  const optimistic = useConfig().config.settings.loading.optimisticThanks;
  if (!pickedUp.length) return null;

  const say = async (id: string, to: ThanksInput["to"], message: ThanksKey) => {
    const key = `${id}:${to}`;
    setBusy(true);
    setProblem(null);
    if (optimistic) {
      setSending((now) => ({ ...now, [key]: message }));
      setJustSaid(key);
      setOpen(null);
    }
    try {
      await api.sayThanks(id, { to, message });
      setJustSaid(key);
      setOpen(null);
      onSaid();
    } catch {
      // It did not send: take it back and offer the choices again.
      setSending(({ [key]: _, ...rest }) => rest);
      setJustSaid(null);
      setOpen({ id, to });
      setProblem("Your thank-you did not send. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const line = (
    one: PickedUp,
    to: ThanksInput["to"],
    who: string,
    sent: ThanksKey | null,
  ) => {
    const said = sent ?? sending[`${one.id}:${to}`] ?? null;
    return said ? (
      <View style={styles.said}>
        <FillUp
          size={22}
          play={justSaid === `${one.id}:${to}`}
          empty={
            <View style={styles.faint}>
              <Art name="heart" size={22} />
            </View>
          }
          full={<Art name="heart" size={22} />}
        />
        <Txt kind="soft" style={shared.grow}>
          You told {who}: "{THANKS[said]}"
        </Txt>
      </View>
    ) : open?.id === one.id && open.to === to ? (
      <View style={styles.block}>
        <Txt kind="strong">Say to {who}</Txt>
        {KEYS.map((key) => (
          <PressScale
            key={key}
            accessibilityRole="button"
            disabled={busy}
            onPress={() => void say(one.id, to, key)}
            style={styles.words}
          >
            <Txt>{THANKS[key]}</Txt>
          </PressScale>
        ))}
        <PressScale
          accessibilityRole="button"
          onPress={() => setOpen(null)}
          style={styles.cancel}
        >
          <Txt kind="strong">Not now</Txt>
        </PressScale>
      </View>
    ) : (
      <PressScale
        accessibilityRole="button"
        onPress={() => {
          setProblem(null);
          setOpen({ id: one.id, to });
        }}
        style={shared.outline}
      >
        <Txt kind="strong">Thank {who}</Txt>
      </PressScale>
    );
  };

  return (
    <View style={{ gap: 12 }}>
      <Txt kind="h2">Picked up</Txt>
      <Txt kind="soft">
        A thank-you is sent without your name. Nobody is told who you are.
      </Txt>
      {problem ? <Txt style={shared.error}>{problem}</Txt> : null}
      {pickedUp.map((one, i) => (
        <RiseIn key={one.id} order={i} style={shared.card}>
          <Txt kind="strong">{one.itemName}</Txt>
          <Txt kind="soft">
            {one.merchantName}, {new Date(one.handedAt).toLocaleDateString()}
          </Txt>
          {line(one, "business", one.merchantName, one.thanked.business)}
          {one.hasGiver
            ? line(
                one,
                "giver",
                "the neighbor who covered it",
                one.thanked.giver,
              )
            : null}
        </RiseIn>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  faint: { opacity: 0.25 },
  said: { flexDirection: "row", alignItems: "center", gap: 8 },
  block: { gap: 8 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: radius,
    borderWidth: 1.5,
    borderColor: colors.line,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.white,
  },
  chipOn: { borderColor: colors.navy, backgroundColor: colors.navy },
  words: {
    minHeight: 48,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: radius,
    justifyContent: "center",
    backgroundColor: colors.cream,
  },
  cancel: { minHeight: 44, justifyContent: "center", alignSelf: "flex-start" },
});
