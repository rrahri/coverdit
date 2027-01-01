import {
  type Giver,
  type WallPayment,
  type WallPaymentsResponse,
  coverdIt,
  initialsOf,
} from "@coverdit/shared";
import { PressScale, SkeletonHandoff } from "@coverdit/ui";
import { useFocusEffect } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { useCallback, useState } from "react";
import { Alert, View } from "react-native";
import { Avatar } from "../../components/Avatar";
import { BusinessScreen } from "../../components/BusinessScreen";
import { Txt } from "../../components/Txt";
import { ApiError, api } from "../../lib/api";
import { usd } from "../../lib/format";
import { shared } from "../../lib/styles";

// What a business is told about a giver, so it can see a real person who
// gives: how long they have been here, and where else they have covered.
function giverLine(giver: Giver) {
  const since = new Date(giver.since).toLocaleDateString(undefined, {
    month: "short",
    year: "numeric",
  });
  const gifts = giver.gifts === 1 ? "1 gift" : `${giver.gifts} gifts`;
  const more = giver.placeCount - giver.places.length;
  const where = giver.places.length
    ? ` at ${giver.places.join(", ")}${more > 0 ? ` and ${more} more` : ""}`
    : "";
  return `On Coverdit since ${since}. ${gifts}${where}.`;
}

const STATUS: Record<WallPayment["status"], string> = {
  waiting: "Waiting on the wall",
  held: "Being held for someone",
  handed_over: "Handed over",
  paid_out: "Paid to you",
};

// What each state of the payout account means, and what the button says.
const ACCOUNT: Record<
  WallPaymentsResponse["account"]["status"],
  { title: string; words: string; button: string | null }
> = {
  not_available: {
    title: "Payouts are not switched on yet",
    words:
      "Coverdit is still setting up payouts to businesses. Nothing is needed from you now. When they open, you will add your bank details here and what neighbors paid for is sent to you.",
    button: null,
  },
  not_set_up: {
    title: "Add your payout account",
    words:
      "Tell us where to send what neighbors pay for. Your bank details go to Stripe, our payments partner, never to Coverdit.",
    button: "Set up payouts",
  },
  pending: {
    title: "Your payout account is being checked",
    words:
      "Stripe is checking the details you gave. This usually takes a day or two.",
    button: "Finish or change the details",
  },
  ready: {
    title: "Your payout account is ready",
    words:
      "You are paid for each covered item when you hand it over. Stripe then sends it on to the bank account you gave.",
    button: "Change the payout account",
  },
};

function Payments({ wallId }: { wallId: string }) {
  const [data, setData] = useState<WallPaymentsResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    () =>
      api
        .payments(wallId)
        .then((body) => {
          setData(body);
          setFailed(false);
        })
        .catch(() => setFailed(true)),
    [wallId],
  );
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  // Stripe's own pages collect the bank details, in the phone's browser.
  const openAccount = async () => {
    setNote(null);
    setBusy(true);
    try {
      const { url } = await api.payoutLink(wallId);
      await WebBrowser.openBrowserAsync(url);
      await load();
    } catch (err) {
      setNote(
        err instanceof ApiError && err.code === "payouts_not_available"
          ? "Payouts could not be opened just now. Please try again later, or ask Coverdit."
          : "That did not open. Check your connection and try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  // Asked twice, because connecting again means giving Stripe the details again.
  const disconnect = () =>
    Alert.alert(
      "Disconnect your payout account?",
      "Anything you are owed for items already handed over is sent to this account first. After that, money for items you hand over waits with Coverdit until you connect an account again.",
      [
        { text: "Keep it", style: "cancel" },
        {
          text: "Disconnect",
          style: "destructive",
          onPress: async () => {
            setNote(null);
            setBusy(true);
            try {
              await api.disconnectPayouts(wallId);
              await load();
            } catch {
              setNote(
                "That did not disconnect. Check your connection and try again.",
              );
            } finally {
              setBusy(false);
            }
          },
        },
      ],
    );

  if (failed && !data) {
    return <Txt>We couldn't load your payments. Check your connection.</Txt>;
  }
  const account = data ? ACCOUNT[data.account.status] : null;
  return (
    <SkeletonHandoff loading={data === null} rows={3} rowHeight={80}>
      {data && account ? (
        <View style={{ gap: 14 }}>
          <View style={shared.card} accessibilityLabel="Payout account">
            <Txt kind="strong">{account.title}</Txt>
            <Txt kind="soft">{account.words}</Txt>
            {data.account.bank ? (
              <View
                accessible
                accessibilityLabel={`Paid to ${data.account.bank.name ?? "your account"}, ending in ${data.account.bank.last4}`}
              >
                <Txt kind="strong">
                  {data.account.bank.name ?? "Account"} ····{" "}
                  {data.account.bank.last4}
                </Txt>
                {data.account.bank.holder ? (
                  <Txt kind="soft">
                    In the name of {data.account.bank.holder}
                  </Txt>
                ) : null}
              </View>
            ) : null}
            {account.button ? (
              <PressScale
                disabled={busy}
                onPress={() => void openAccount()}
                accessibilityRole="button"
                style={[shared.solid, busy && shared.off]}
              >
                <Txt kind="strong" style={shared.white}>
                  {account.button}
                </Txt>
              </PressScale>
            ) : null}
            {data.account.canDisconnect ? (
              <PressScale
                disabled={busy}
                onPress={disconnect}
                accessibilityRole="button"
                style={[
                  { minHeight: 44, justifyContent: "center" },
                  busy && shared.off,
                ]}
              >
                <Txt kind="strong" style={shared.error}>
                  Disconnect this payout account
                </Txt>
              </PressScale>
            ) : null}
            {note ? (
              <Txt style={shared.error} accessibilityLiveRegion="assertive">
                {note}
              </Txt>
            ) : null}
          </View>

          <View style={shared.card} accessibilityLabel="Totals">
            <Txt kind="strong">Paid for by neighbors</Txt>
            <View style={shared.row}>
              <Txt style={shared.grow}>Handed over</Txt>
              <Txt kind="h2">{usd(data.handedOverCents)}</Txt>
            </View>
            <View style={shared.row}>
              <Txt style={shared.grow}>Still waiting on your wall</Txt>
              <Txt kind="h2">{usd(data.waitingCents)}</Txt>
            </View>
            <View style={shared.row}>
              <Txt style={shared.grow}>Paid to you so far</Txt>
              <Txt kind="h2">{usd(data.paidOutCents)}</Txt>
            </View>
            <Txt kind="soft">
              At each item's menu price. Items you put up yourself are free to
              the person and are not counted.
            </Txt>
          </View>

          <Txt kind="strong">Latest</Txt>
          {data.recent.length ? (
            data.recent.map((row) => (
              <View
                key={row.id}
                accessible
                style={[shared.row, { minHeight: 56 }]}
              >
                <Avatar
                  avatar={row.giver?.avatar}
                  initials={row.giver?.name ? initialsOf(row.giver.name) : null}
                />
                <View style={shared.grow}>
                  <Txt kind="strong">{coverdIt(row.giver?.name)}</Txt>
                  <Txt kind="soft">
                    {row.itemName}. {STATUS[row.status]},{" "}
                    {new Date(row.at).toLocaleDateString()}
                  </Txt>
                  {row.giver ? (
                    <Txt kind="soft">{giverLine(row.giver)}</Txt>
                  ) : null}
                </View>
                <Txt kind="strong">{usd(row.amountCents)}</Txt>
              </View>
            ))
          ) : (
            <Txt kind="soft">
              Nothing yet. When a neighbor pays for something on your wall, it
              shows up here.
            </Txt>
          )}
        </View>
      ) : null}
    </SkeletonHandoff>
  );
}

// The money side, for a business's admins: the account that is paid out to, and
// what neighbors have paid for.
export default function Money() {
  return (
    <BusinessScreen title="Money">
      {(wall) =>
        wall.can.payments ? (
          <Payments key={wall.id} wallId={wall.id} />
        ) : (
          <Txt kind="soft">An admin of the business looks after payments.</Txt>
        )
      }
    </BusinessScreen>
  );
}
