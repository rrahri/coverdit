import { giftTotals } from "@coverdit/shared";
import {
  AmountRoll,
  ButtonProgress,
  PressScale,
  RiseIn,
  TapPillGlide,
  colors,
  radius,
  useMotion,
} from "@coverdit/ui";
import { PlatformPay, PlatformPayButton } from "@stripe/stripe-react-native";
import * as Crypto from "expo-crypto";
import { router } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { StyleSheet, TextInput, View } from "react-native";
import { Art } from "../../components/Art";
import { Screen } from "../../components/Screen";
import { Txt } from "../../components/Txt";
import { ApiError, api } from "../../lib/api";
import { useConfig } from "../../lib/config";
import { centsFromText, usd, usdShort } from "../../lib/format";
import {
  type PayResult,
  payWithCard,
  payWithWallet,
  preparePayments,
} from "../../lib/pay";
import { useSession } from "../../lib/session";

export default function Give() {
  const { config } = useConfig();
  const { account } = useSession();
  const { payments } = config.settings;
  const key = config.stripePublishableKey;
  const open = payments.enabled && key !== null;

  if (!open) {
    return (
      <Screen>
        <Txt kind="h1">Give</Txt>
        <RiseIn style={styles.notice}>
          <Art name="gift" size={56} />
          <Txt style={styles.grow}>
            Giving in the app opens soon. You can already see who has joined
            under Places.
          </Txt>
        </RiseIn>
      </Screen>
    );
  }
  if (!account) {
    return (
      <Screen>
        <Txt kind="h1">Give</Txt>
        <Txt>Sign in first, so we can send your receipt.</Txt>
        <PressScale
          onPress={() => router.push("/welcome")}
          style={styles.signIn}
        >
          <Txt kind="strong" style={{ color: colors.white }}>
            Sign in
          </Txt>
        </PressScale>
      </Screen>
    );
  }
  return <GiveForm publishableKey={key} />;
}

function GiveForm({ publishableKey }: { publishableKey: string }) {
  const { config } = useConfig();
  const { payments } = config.settings;
  const { success } = useMotion();
  const presets = payments.presetCents;
  const [cents, setCents] = useState<number | null>(
    presets[Math.floor((presets.length - 1) / 2)] ?? payments.minCents,
  );
  const [typed, setTyped] = useState("");
  const [chosenTip, setTip] = useState(payments.defaultTipPercent);
  // An admin can change the choices while the screen is open.
  const tip = payments.tipPercents.includes(chosenTip)
    ? chosenTip
    : payments.defaultTipPercent;
  const [wallet, setWallet] = useState(false);
  const [ready, setReady] = useState(false);
  const [state, setState] = useState<"idle" | "busy" | "done">("idle");
  const [error, setError] = useState<string | null>(null);
  const [thanks, setThanks] = useState<number | null>(null);

  useEffect(() => {
    let current = true;
    preparePayments(publishableKey)
      .then((supported) => {
        if (current) setWallet(supported);
      })
      .catch(() => {})
      .finally(() => {
        if (current) setReady(true);
      });
    return () => {
      current = false;
    };
  }, [publishableKey]);

  const allowed =
    cents !== null && cents >= payments.minCents && cents <= payments.maxCents;
  const totals = giftTotals(allowed ? cents : 0, tip);

  // The same choice keeps the same id, so trying again after a dropped connection or a
  // closed sheet carries on with one gift. A new choice, or a finished gift, gets a new id.
  const attempt = useRef({ choice: "", id: "" });
  const requestId = () => {
    const choice = `${cents}/${tip}`;
    if (attempt.current.choice !== choice) {
      attempt.current = { choice, id: Crypto.randomUUID() };
    }
    return attempt.current.id;
  };

  const pay = async (how: "wallet" | "card") => {
    if (!allowed || state !== "idle") return;
    setError(null);
    setThanks(null);
    setState("busy");
    try {
      const gift = await api.createGift({
        requestId: requestId(),
        giftCents: cents,
        tipPercent: tip,
      });
      const result: PayResult =
        how === "wallet"
          ? await payWithWallet(gift, publishableKey)
          : await payWithCard(gift);
      if (result === "canceled") return setState("idle");
      attempt.current = { choice: "", id: "" };
      success();
      setThanks(gift.totalCents);
      setState("done");
      setTimeout(() => setState("idle"), 2200);
    } catch (err) {
      setState("idle");
      setError(message(err));
    }
  };

  const limits = `Choose from ${usdShort(payments.minCents)} to ${usdShort(payments.maxCents)}.`;
  return (
    <Screen form>
      <Txt kind="h1">Give</Txt>
      <View style={styles.total}>
        <AmountRoll text={usd(totals.totalCents)} style={styles.big} />
        <Txt>
          {totals.tipCents
            ? `${usd(totals.giftCents)} gift and ${usd(totals.tipCents)} to help run Coverdit`
            : "All of it goes to your gift"}
        </Txt>
      </View>

      <Txt kind="h2">How much?</Txt>
      <TapPillGlide
        label="How much to give"
        options={presets.map((c) => ({ value: c, label: usdShort(c) }))}
        value={typed ? null : cents}
        onChange={(value) => {
          setTyped("");
          setCents(value);
        }}
        height={56}
        style={styles.choices}
        pillStyle={styles.pill}
        renderOption={(option, on) => (
          <Txt kind="h2" style={on && { color: colors.white }}>
            {option.label}
          </Txt>
        )}
      />
      <TextInput
        value={typed}
        onChangeText={(text) => {
          setTyped(text);
          setCents(text ? centsFromText(text) : (presets[0] ?? null));
        }}
        placeholder="Other amount, in dollars"
        placeholderTextColor={colors.text}
        accessibilityLabel="Other amount, in dollars"
        keyboardType="decimal-pad"
        maxLength={9}
        style={[styles.input, !allowed && { borderColor: colors.error }]}
      />
      {allowed ? null : <Txt style={styles.error}>{limits}</Txt>}

      <Txt kind="h2">Help run Coverdit</Txt>
      <Txt kind="soft">
        Coverdit is a nonprofit. This extra keeps the app going, and 0% is fine.
      </Txt>
      <TapPillGlide
        label="Extra to help run Coverdit"
        options={payments.tipPercents.map((p) => ({
          value: p,
          label: `${p}%`,
        }))}
        value={tip}
        onChange={setTip}
        height={48}
        style={styles.choices}
        pillStyle={styles.pill}
        renderOption={(option, on) => (
          <Txt kind="strong" style={on && { color: colors.white }}>
            {option.label}
          </Txt>
        )}
      />

      {error ? (
        <Txt style={styles.error} accessibilityLiveRegion="assertive">
          {error}
        </Txt>
      ) : null}
      {thanks !== null ? (
        <RiseIn style={styles.notice}>
          <Art name="heart" size={48} />
          <Txt style={styles.grow} accessibilityLiveRegion="polite">
            Thank you for giving {usd(thanks)}. It shows under You in a moment.
          </Txt>
        </RiseIn>
      ) : null}

      {wallet ? (
        <PlatformPayButton
          // Apple allows its "Donate" wording only for nonprofits it has approved, so
          // this uses the plain button until that approval is in place.
          type={PlatformPay.ButtonType.Default}
          appearance={PlatformPay.ButtonStyle.Black}
          borderRadius={radius}
          disabled={!allowed || state !== "idle"}
          onPress={() => void pay("wallet")}
          style={styles.wallet}
        />
      ) : null}
      <ButtonProgress
        state={state}
        disabled={!ready || !allowed}
        onPress={() => void pay("card")}
        label={`Pay ${usd(totals.totalCents)} with a card`}
        busyLabel="Working on it"
        doneLabel="Paid"
        color={colors.gold}
        tint={colors.navy}
      >
        <Art name="card" size={32} />
        <Txt kind="strong">Pay with a card</Txt>
      </ButtonProgress>
    </Screen>
  );
}

function message(err: unknown): string {
  if (!(err instanceof ApiError)) {
    // From Stripe, already written for the person paying.
    return err instanceof Error && err.message
      ? err.message
      : "That did not go through. You have not been charged.";
  }
  switch (err.code) {
    case "unreachable":
      return "We couldn't reach Coverdit. Check your connection and try again.";
    case "signed_out":
      return "Please sign in again, then try once more.";
    case "payments_off":
      return "Giving is switched off right now. You have not been charged.";
    case "amount_not_allowed":
      return "That amount is not allowed. Please choose another.";
    default:
      return "Something went wrong on our side. You have not been charged.";
  }
}

const styles = StyleSheet.create({
  total: {
    backgroundColor: colors.gold,
    borderRadius: radius,
    padding: 18,
    gap: 4,
  },
  big: {
    fontFamily: "ExtraBold",
    fontSize: 46,
    lineHeight: 54,
    letterSpacing: -1,
    color: colors.navy,
  },
  choices: { backgroundColor: colors.mist, borderRadius: radius },
  pill: { backgroundColor: colors.navy, borderRadius: radius },
  input: {
    minHeight: 54,
    borderWidth: 1.5,
    borderColor: colors.field,
    borderRadius: radius,
    paddingHorizontal: 16,
    fontFamily: "Regular",
    fontSize: 17,
    color: colors.navy,
  },
  error: { color: colors.error, fontFamily: "Bold" },
  notice: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    padding: 16,
    borderRadius: radius,
    backgroundColor: colors.cream,
  },
  grow: { flex: 1 },
  wallet: { width: "100%", height: 56 },
  signIn: {
    minHeight: 56,
    borderRadius: radius,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.navy,
  },
});
