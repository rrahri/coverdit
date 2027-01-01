import type { HoldResponse, ManagedWall, Ticket } from "@coverdit/shared";
import { PressScale, colors, radius } from "@coverdit/ui";
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { api } from "../lib/api";
import { shared } from "../lib/styles";
import { pickupTimes } from "./TicketExtras";
import { Txt } from "./Txt";

const clock = (when: number | string) =>
  new Date(when).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });

// What a suggestion from the business says, for either side to read.
const offerText = (offer: NonNullable<Ticket["offer"]>, itemName: string) =>
  offer.itemName
    ? `${offer.itemName} in place of ${itemName}`
    : offer.pickupAt
      ? `picking up around ${clock(offer.pickupAt)}`
      : "a change";

// On a ticket: where the pickup stands with a business that confirms each one
// itself, and a way to say yes to a change it suggested. To turn one down the
// person gives the item back, as with any ticket.
export function TicketApproval({
  ticket,
  onChanged,
}: { ticket: Ticket; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  if (ticket.approval === "pending") {
    return (
      <View style={styles.box} accessibilityLiveRegion="polite">
        <Txt kind="strong">Waiting for {ticket.merchantName} to confirm</Txt>
        <Txt kind="soft">
          They have been asked. If they do not answer soon, it confirms itself.
        </Txt>
      </View>
    );
  }
  if (ticket.approval !== "offer" || !ticket.offer) {
    return ticket.insteadOf ? (
      <Txt kind="soft">In place of {ticket.insteadOf}.</Txt>
    ) : null;
  }
  const accept = async () => {
    setBusy(true);
    setProblem(null);
    try {
      await api.acceptOffer(ticket.id);
      onChanged();
    } catch {
      setProblem("That did not save. Try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <View style={styles.box} accessibilityLiveRegion="polite">
      <Txt kind="strong">{ticket.merchantName} suggested a change</Txt>
      <Txt>
        They suggested {offerText(ticket.offer, ticket.itemName)}. Say yes, or
        give it back below if that does not work for you.
      </Txt>
      <PressScale
        accessibilityRole="button"
        disabled={busy}
        onPress={() => void accept()}
        style={shared.solid}
      >
        <Txt kind="strong" style={shared.white}>
          Yes, that works
        </Txt>
      </PressScale>
      {problem ? <Txt style={shared.error}>{problem}</Txt> : null}
    </View>
  );
}

type Hold = ManagedWall["holds"][number];

// Beside a held item at the counter: confirm it, suggest another time, or
// offer another item from the menu.
export function HoldActions({
  wall,
  hold,
  run,
}: {
  wall: ManagedWall;
  hold: Hold;
  run: (action: () => Promise<unknown>) => Promise<boolean>;
}) {
  const [open, setOpen] = useState<"time" | "item" | null>(null);
  if (!wall.approvalAllowed) return null;
  const answer = async (body: HoldResponse) => {
    if (await run(() => api.answerHold(wall.id, hold.id, body))) setOpen(null);
  };
  const times = hold.offerUntil ? pickupTimes(Date.now(), hold.offerUntil) : [];
  const others = wall.items.filter(
    (item) => item.active && item.name !== hold.itemName,
  );
  return (
    <View style={styles.actions}>
      {hold.approval === "pending" ? (
        <Txt kind="strong">Waiting for you to confirm.</Txt>
      ) : hold.approval === "offer" && hold.offer ? (
        <Txt kind="strong">
          You suggested {offerText(hold.offer, hold.itemName)}. Waiting for
          their answer.
        </Txt>
      ) : null}
      {hold.insteadOf ? (
        <Txt kind="soft">In place of {hold.insteadOf}.</Txt>
      ) : null}
      <View style={styles.chips}>
        {hold.approval === "pending" ? (
          <PressScale
            accessibilityRole="button"
            onPress={() => void answer({ action: "approve" })}
            style={[styles.chip, styles.chipOn]}
          >
            <Txt kind="strong" style={shared.white}>
              Confirm
            </Txt>
          </PressScale>
        ) : null}
        {times.length ? (
          <PressScale
            accessibilityRole="button"
            accessibilityState={{ expanded: open === "time" }}
            onPress={() => setOpen(open === "time" ? null : "time")}
            style={styles.chip}
          >
            <Txt kind="strong">Suggest a time</Txt>
          </PressScale>
        ) : null}
        {others.length ? (
          <PressScale
            accessibilityRole="button"
            accessibilityState={{ expanded: open === "item" }}
            onPress={() => setOpen(open === "item" ? null : "item")}
            style={styles.chip}
          >
            <Txt kind="strong">Offer another item</Txt>
          </PressScale>
        ) : null}
      </View>
      {open === "time" ? (
        <View style={styles.chips}>
          {times.map((at) => (
            <PressScale
              key={at}
              accessibilityRole="button"
              accessibilityLabel={`Suggest around ${clock(at)}`}
              onPress={() =>
                void answer({
                  action: "time",
                  pickupAt: new Date(at).toISOString(),
                })
              }
              style={styles.chip}
            >
              <Txt kind="strong">{clock(at)}</Txt>
            </PressScale>
          ))}
        </View>
      ) : null}
      {open === "item" ? (
        <View style={styles.chips}>
          {others.map((item) => (
            <PressScale
              key={item.id}
              accessibilityRole="button"
              accessibilityLabel={`Offer ${item.name} instead`}
              onPress={() => void answer({ action: "item", itemId: item.id })}
              style={styles.chip}
            >
              <Txt kind="strong">{item.name}</Txt>
            </PressScale>
          ))}
        </View>
      ) : null}
    </View>
  );
}

// On the Times screen: whether the business confirms each pickup itself.
export function ApprovalMode({
  wall,
  run,
}: {
  wall: ManagedWall;
  run: (action: () => Promise<unknown>) => Promise<boolean>;
}) {
  if (!wall.approvalAllowed) return null;
  const choices = [
    {
      mode: "auto" as const,
      label: "Confirm every pickup for me",
      hint: "Anyone who claims inside your pickup times is confirmed at once.",
    },
    {
      mode: "manual" as const,
      label: "I will confirm each pickup",
      hint: "You are asked each time. One you do not answer confirms itself after a while.",
    },
  ];
  return (
    <View style={shared.card} accessibilityLabel="Confirming pickups">
      <Txt kind="strong">Confirming pickups</Txt>
      {choices.map((choice) => (
        <PressScale
          key={choice.mode}
          accessibilityRole="radio"
          accessibilityState={{ selected: wall.approval === choice.mode }}
          onPress={() => void run(() => api.setApproval(wall.id, choice.mode))}
          style={[styles.choice, wall.approval === choice.mode && styles.on]}
        >
          <Txt kind="strong">{choice.label}</Txt>
          <Txt kind="soft">{choice.hint}</Txt>
        </PressScale>
      ))}
      <Txt kind="soft">
        Either way you can suggest another time or offer another item on a
        claim, from Today.
      </Txt>
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    gap: 8,
    padding: 12,
    borderRadius: radius,
    backgroundColor: colors.cream,
  },
  actions: { gap: 8, marginTop: 6 },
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
  choice: {
    gap: 2,
    padding: 12,
    borderRadius: radius,
    borderWidth: 1.5,
    borderColor: colors.line,
    backgroundColor: colors.white,
  },
  on: { borderColor: colors.navy },
});
