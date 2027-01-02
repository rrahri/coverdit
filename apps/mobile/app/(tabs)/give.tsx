import {
  GIFT_QUANTITY_MAX,
  type GiftArea,
  type GivePlace,
  type Merchant,
  type WallItem,
  areaText,
  feeRateText,
  giftFee,
  giftThanks,
  giftTotals,
} from "@coverdit/shared";
import {
  AmountRoll,
  ButtonProgress,
  FillUp,
  PressScale,
  RiseIn,
  TapPillGlide,
  ToggleSquash,
  colors,
  radius,
  useMotion,
} from "@coverdit/ui";
import { PlatformPay, PlatformPayButton } from "@stripe/stripe-react-native";
import * as Crypto from "expo-crypto";
import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Image, StyleSheet, TextInput, View } from "react-native";
import { Art } from "../../components/Art";
import { ItemMedia } from "../../components/ItemMedia";
import { Screen } from "../../components/Screen";
import { Txt } from "../../components/Txt";
import { Wanted } from "../../components/Wanted";
import { ApiError, api, mediaUrl } from "../../lib/api";
import { useConfig } from "../../lib/config";
import { centsFromText, usd, usdShort } from "../../lib/format";
import {
  type PayResult,
  payWithCard,
  payWithWallet,
  preparePayments,
} from "../../lib/pay";
import { useSession } from "../../lib/session";
import { shared } from "../../lib/styles";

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
        <Wanted />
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
  // The processing fee starts on. The giver can take it off when that is allowed.
  const [feeOn, setFeeOn] = useState(true);
  const coverFee = feeOn || !payments.feeOptional;
  const [wallet, setWallet] = useState(false);
  const [ready, setReady] = useState(false);
  const [state, setState] = useState<"idle" | "busy" | "done">("idle");
  const [error, setError] = useState<string | null>(null);
  const [thanks, setThanks] = useState<string | null>(null);
  // An item on a place's wall, or money not tied to any wall.
  // Until the giver chooses, the screen opens on an item when some place has
  // one to cover, and on any amount when none does, so paying is never greyed
  // out with nothing to pick.
  const [chosenMode, setMode] = useState<"item" | "amount" | null>(null);
  const [noneReady, setNoneReady] = useState(false);
  useEffect(() => {
    api
      .givePlaces()
      .then((body) => setNoneReady(!body.places.some((place) => place.ready)))
      .catch(() => {});
  }, []);
  const mode = chosenMode ?? (noneReady ? "amount" : "item");
  // Money not tied to a wall may be given to a city, or left for anywhere.
  const { account } = useSession();
  const [cities, setCities] = useState<GiftArea[]>([]);
  const [chosenArea, setArea] = useState<GiftArea | null>(null);
  useEffect(() => {
    api
      .giveCities()
      .then((body) => setCities(body.cities))
      .catch(() => {});
  }, []);
  const area =
    mode === "amount" && chosenArea && cities.includes(chosenArea)
      ? chosenArea
      : null;
  const [picked, setPicked] = useState<Picked | null>(null);
  const [quantity, setQuantity] = useState(1);
  const pick = useCallback((choice: Picked | null) => {
    setPicked(choice);
    setQuantity(1);
    if (choice) setMode("item");
  }, []);
  const item = mode === "item" ? picked?.item : undefined;
  // A wall's "Cover one" button sends an item here, whatever was showing before.
  const sent = useLocalSearchParams<{ item?: string }>().item;
  useEffect(() => {
    if (sent) setMode("item");
  }, [sent]);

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

  // The most of one item a single gift can cover, under the largest gift allowed.
  const mostItems = item
    ? Math.max(
        1,
        Math.min(
          GIFT_QUANTITY_MAX,
          Math.floor(payments.maxCents / item.priceCents),
          // What the business will still take today.
          item.coverLeftToday ?? GIFT_QUANTITY_MAX,
        ),
      )
    : 1;
  const giftCents = item ? item.priceCents * quantity : cents;
  const allowed =
    mode === "item"
      ? item !== undefined && item.priceCents * quantity <= payments.maxCents
      : cents !== null &&
        cents >= payments.minCents &&
        cents <= payments.maxCents;
  const totals = giftTotals(
    allowed && giftCents !== null ? giftCents : 0,
    tip,
    giftFee(payments, coverFee),
  );

  // The same choice keeps the same id, so trying again after a dropped connection or a
  // closed sheet carries on with one gift. A new choice, or a finished gift, gets a new id.
  const attempt = useRef({ choice: "", id: "" });
  const requestId = () => {
    const choice = `${item?.id ?? ""}/${quantity}/${giftCents}/${tip}/${totals.feeCents}/${area ? areaText(area) : ""}`;
    if (attempt.current.choice !== choice) {
      attempt.current = { choice, id: Crypto.randomUUID() };
    }
    return attempt.current.id;
  };

  const pay = async (how: "wallet" | "card") => {
    if (!allowed || giftCents === null || state !== "idle") return;
    setError(null);
    setThanks(null);
    setState("busy");
    try {
      const gift = await api.createGift({
        requestId: requestId(),
        giftCents,
        tipPercent: tip,
        coverFee,
        ...(item ? { itemId: item.id, quantity } : {}),
        ...(area ? { area } : {}),
      });
      const result: PayResult =
        how === "wallet"
          ? await payWithWallet(gift, publishableKey)
          : await payWithCard(gift);
      if (result === "canceled") return setState("idle");
      attempt.current = { choice: "", id: "" };
      success();
      setThanks(
        item && picked
          ? `Thank you. ${quantity} × ${item.name} will be on the wall at ${picked.place.name} in a moment.`
          : giftThanks(account?.name ?? null, gift.area),
      );
      setState("done");
      setTimeout(() => setState("idle"), 2200);
    } catch (err) {
      setState("idle");
      setError(message(err));
      // The price or the item changed under us: show the wall as it is now.
      if (
        err instanceof ApiError &&
        (err.code === "price_changed" ||
          err.code === "item_not_available" ||
          err.code === "cover_limit")
      ) {
        pick(null);
      }
    }
  };

  const limits = `Choose from ${usdShort(payments.minCents)} to ${usdShort(payments.maxCents)}.`;
  return (
    <Screen form>
      <Txt kind="h1">Give</Txt>
      <View style={styles.total}>
        <AmountRoll text={usd(totals.totalCents)} style={styles.big} />
        <Txt>
          {item && picked
            ? `${quantity} × ${item.name} at ${picked.place.name}${totals.tipCents ? `, and ${usd(totals.tipCents)} to help run Coverdit` : ""}`
            : mode === "item"
              ? "Choose something to cover"
              : totals.tipCents
                ? `${usd(totals.giftCents)} gift and ${usd(totals.tipCents)} to help run Coverdit`
                : "All of it goes to your gift"}
          {totals.feeCents
            ? `, plus a ${usd(totals.feeCents)} processing fee`
            : ""}
        </Txt>
      </View>

      <TapPillGlide
        label="What to give"
        options={MODES}
        value={mode}
        onChange={setMode}
        height={48}
        style={styles.choices}
        pillStyle={styles.pill}
        renderOption={(option, on) => (
          <Txt kind="strong" style={on && { color: colors.white }}>
            {option.label}
          </Txt>
        )}
      />

      {mode === "item" ? (
        <>
          <ItemPicker picked={picked} onPick={pick} />
          {item ? (
            <>
              <Txt kind="h2">How many?</Txt>
              <View style={shared.row}>
                <PressScale
                  accessibilityLabel="One fewer"
                  disabled={quantity <= 1}
                  onPress={() => setQuantity(quantity - 1)}
                  style={[shared.outline, quantity <= 1 && shared.off]}
                >
                  <Txt kind="h2">−</Txt>
                </PressScale>
                <Txt kind="h2" accessibilityLabel={`${quantity}`}>
                  {quantity}
                </Txt>
                <PressScale
                  accessibilityLabel="One more"
                  disabled={quantity >= mostItems}
                  onPress={() => setQuantity(quantity + 1)}
                  style={[shared.outline, quantity >= mostItems && shared.off]}
                >
                  <Txt kind="h2">+</Txt>
                </PressScale>
                <Txt kind="soft" style={shared.grow}>
                  {usdShort(item.priceCents)} each
                </Txt>
              </View>
              {allowed ? null : (
                <Txt style={styles.error}>
                  This item costs more than the largest gift allowed.
                </Txt>
              )}
            </>
          ) : null}
        </>
      ) : (
        <AmountChooser
          presets={presets}
          cents={cents}
          typed={typed}
          allowed={allowed}
          limits={limits}
          onPreset={(value) => {
            setTyped("");
            setCents(value);
          }}
          onType={(text) => {
            setTyped(text);
            setCents(text ? centsFromText(text) : (presets[0] ?? null));
          }}
        />
      )}
      {mode === "amount" && cities.length ? (
        <>
          <Txt kind="h2">Where should it help someone?</Txt>
          <View
            accessibilityRole="radiogroup"
            style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}
          >
            {[null, ...cities].map((option) => {
              const on = option === area;
              return (
                <PressScale
                  key={option ? areaText(option) : "anywhere"}
                  onPress={() => setArea(option)}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: on }}
                  style={[
                    shared.outline,
                    on && { backgroundColor: colors.navy },
                  ]}
                >
                  <Txt kind="strong" style={on && { color: colors.white }}>
                    {option ? areaText(option) : "Anywhere in the nation"}
                  </Txt>
                </PressScale>
              );
            })}
          </View>
        </>
      ) : null}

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

      {payments.feeEnabled && feeRateText(payments) ? (
        <>
          <Txt kind="h2">Processing fee</Txt>
          <View style={styles.fee}>
            {payments.feeOptional ? (
              <ToggleSquash
                value={feeOn}
                onChange={setFeeOn}
                label="Add the card processing fee, so your whole gift arrives"
              />
            ) : null}
            <Txt style={styles.grow}>
              {`The card company charges ${feeRateText(payments)}. This is added so your whole gift arrives${totals.feeCents ? `: ${usd(totals.feeCents)}` : ""}`}
            </Txt>
          </View>
        </>
      ) : null}

      {error ? (
        <Txt style={styles.error} accessibilityLiveRegion="assertive">
          {error}
        </Txt>
      ) : null}
      {thanks !== null ? (
        <RiseIn style={styles.notice}>
          <FillUp
            size={48}
            play
            empty={
              <View style={styles.faint}>
                <Art name="heart" size={48} />
              </View>
            }
            full={<Art name="heart" size={48} />}
          />
          <Txt style={styles.grow} accessibilityLiveRegion="polite">
            {thanks}
          </Txt>
        </RiseIn>
      ) : null}

      {mode === "item" && !item ? (
        <Txt kind="soft">
          Choose something to cover first, or switch to Any amount above to give
          without choosing a place.
        </Txt>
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

type Picked = { place: Merchant; item: WallItem };
const MODES = [
  { value: "item", label: "An item" },
  { value: "amount", label: "Any amount" },
] as const;

// Any dollar amount, not tied to a wall.
function AmountChooser({
  presets,
  cents,
  typed,
  allowed,
  limits,
  onPreset,
  onType,
}: {
  presets: number[];
  cents: number | null;
  typed: string;
  allowed: boolean;
  limits: string;
  onPreset: (cents: number) => void;
  onType: (text: string) => void;
}) {
  return (
    <>
      <Txt kind="h2">How much?</Txt>
      <TapPillGlide
        label="How much to give"
        options={presets.map((c) => ({ value: c, label: usdShort(c) }))}
        value={typed ? null : cents}
        onChange={onPreset}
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
        onChangeText={onType}
        placeholder="Other amount, in dollars"
        placeholderTextColor={colors.text}
        accessibilityLabel="Other amount, in dollars"
        keyboardType="decimal-pad"
        maxLength={9}
        style={[styles.input, !allowed && { borderColor: colors.error }]}
      />
      {allowed ? null : <Txt style={styles.error}>{limits}</Txt>}
    </>
  );
}

// Choose a place, then one of the things on its wall that a giver can pay for.
// Opened from a wall's "Cover one" button, it starts with that item chosen.
const townOf = (place: GivePlace) =>
  [place.city, place.state].filter(Boolean).join(", ");
// A place's logo in a small round badge, or the shop drawing when it has none.
function PlaceLogo({ place }: { place: GivePlace }) {
  const [broken, setBroken] = useState(false);
  return (
    <View style={styles.logo}>
      {place.logoUrl && !broken ? (
        <Image
          source={{ uri: mediaUrl(place.logoUrl) }}
          style={styles.logoPicture}
          resizeMode="contain"
          onError={() => setBroken(true)}
        />
      ) : (
        <Art name="shop" size={24} />
      )}
    </View>
  );
}

function ItemPicker({
  picked,
  onPick,
}: { picked: Picked | null; onPick: (choice: Picked | null) => void }) {
  const params = useLocalSearchParams<{ item?: string; place?: string }>();
  const [places, setPlaces] = useState<GivePlace[] | null>(null);
  const [search, setSearch] = useState("");
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [place, setPlace] = useState<Merchant | null>(picked?.place ?? null);
  const [items, setItems] = useState<WallItem[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    api
      .givePlaces()
      .then((body) => setPlaces(body.places))
      .catch(() => setFailed(true));
  }, []);

  // A place to open: the one the wall screen sent, or the one tapped here.
  const placeId = params.place ?? place?.id ?? chosenId;
  const wanted = params.item;
  useEffect(() => {
    if (!placeId) return;
    let current = true;
    setItems(null);
    api
      .wall(placeId)
      .then((body) => {
        if (!current) return;
        const buyable = body.items.filter(
          (item) => item.active && item.priceCents > 0,
        );
        setPlace(body.merchant);
        setItems(buyable);
        const sent = buyable.find((item) => item.id === wanted);
        if (sent) onPick({ place: body.merchant, item: sent });
      })
      .catch(() => {
        if (current) setFailed(true);
      });
    return () => {
      current = false;
    };
  }, [placeId, wanted, onPick]);

  if (failed) {
    return <Txt>We couldn't load the places. Check your connection.</Txt>;
  }
  const wantedText = search.trim().toLowerCase();
  const shown = (places ?? []).filter(
    (option) =>
      !wantedText ||
      `${option.name} ${option.city} ${option.state}`
        .toLowerCase()
        .includes(wantedText),
  );
  const ready = shown.filter((option) => option.ready);
  // Not ready to give at, but showing items people can ask the price of.
  const asking = shown.filter((option) => !option.ready && option.hoped > 0);
  const soon = shown.filter((option) => !option.ready && option.hoped === 0);
  if (!placeId) {
    return (
      <>
        <Txt kind="h2">Where?</Txt>
        {places === null ? (
          <Txt kind="soft">Loading places…</Txt>
        ) : places.length === 0 ? (
          <Txt kind="soft">No places yet. You can still give any amount.</Txt>
        ) : (
          <>
            {places.length > 5 ? (
              <TextInput
                value={search}
                onChangeText={setSearch}
                placeholder="Search by name or town"
                placeholderTextColor={colors.text}
                accessibilityLabel="Search places by name or town"
                autoCorrect={false}
                clearButtonMode="while-editing"
                maxLength={60}
                style={shared.input}
              />
            ) : null}
            {ready.map((option) => (
              <PressScale
                key={option.id}
                accessibilityLabel={`Give at ${option.name}`}
                onPress={() => setChosenId(option.id)}
                style={[shared.card, shared.row]}
              >
                <PlaceLogo place={option} />
                <View style={shared.grow}>
                  <Txt kind="strong">{option.name}</Txt>
                  <Txt kind="soft">{townOf(option)}</Txt>
                </View>
                <Txt kind="h2">›</Txt>
              </PressScale>
            ))}
            {ready.length === 0 ? (
              <Txt kind="soft">
                {search.trim()
                  ? "No place you can give at matches that."
                  : "No place is ready to give at yet. You can still give any amount."}
              </Txt>
            ) : null}
            {asking.length ? (
              <>
                <Txt kind="h2">Ask for a price</Txt>
                <Txt kind="soft">
                  These places show what they could offer but have not set
                  prices yet. Open one and ask, and we let the business know.
                </Txt>
                {asking.map((option) => (
                  <PressScale
                    key={option.id}
                    accessibilityLabel={`See what ${option.name} could offer`}
                    onPress={() =>
                      router.push({
                        pathname: "/wall/[id]",
                        params: { id: option.id },
                      })
                    }
                    style={[shared.card, shared.row]}
                  >
                    <PlaceLogo place={option} />
                    <View style={shared.grow}>
                      <Txt kind="strong">{option.name}</Txt>
                      <Txt kind="soft">
                        {townOf(option)} ·{" "}
                        {option.hoped === 1
                          ? "1 item"
                          : `${option.hoped} items`}
                      </Txt>
                    </View>
                    <Txt kind="h2">›</Txt>
                  </PressScale>
                ))}
              </>
            ) : null}
            {soon.length ? (
              <>
                <Txt kind="h2">Coming soon</Txt>
                <Txt kind="soft">
                  These places have signed up and are getting ready. You can
                  give there once they open.
                </Txt>
                {soon.map((option) => (
                  <View
                    key={option.id}
                    accessible
                    accessibilityLabel={`${option.name}, coming soon`}
                    accessibilityState={{ disabled: true }}
                    style={[shared.card, shared.row, shared.off]}
                  >
                    <PlaceLogo place={option} />
                    <View style={shared.grow}>
                      <Txt kind="strong">{option.name}</Txt>
                      <Txt kind="soft">{townOf(option)}</Txt>
                    </View>
                    <Txt kind="soft">Coming soon</Txt>
                  </View>
                ))}
              </>
            ) : null}
          </>
        )}
        <Wanted />
      </>
    );
  }
  return (
    <>
      <View style={shared.row}>
        <Txt kind="h2" style={shared.grow}>
          {place?.name ?? "Loading…"}
        </Txt>
        <PressScale
          onPress={() => {
            router.setParams({ item: undefined, place: undefined });
            setChosenId(null);
            setPlace(null);
            setItems(null);
            onPick(null);
          }}
          style={shared.outline}
        >
          <Txt kind="strong">Change place</Txt>
        </PressScale>
      </View>
      {items === null ? (
        <Txt kind="soft">Loading the wall…</Txt>
      ) : items.length === 0 ? (
        <Txt kind="soft">
          This place has nothing a giver can cover right now. Choose another
          place, or give any amount.
        </Txt>
      ) : (
        items.map((option) => {
          const on = picked?.item.id === option.id;
          const full = option.coverLeftToday === 0;
          return (
            <PressScale
              key={option.id}
              accessibilityLabel={`${option.name}, ${usdShort(option.priceCents)}${full ? ", fully covered for today" : ""}`}
              accessibilityState={{ selected: on, disabled: full }}
              disabled={full}
              onPress={() => place && onPick({ place, item: option })}
              style={[
                shared.card,
                shared.row,
                full && shared.off,
                on && { borderColor: colors.navy, borderWidth: 2.5 },
              ]}
            >
              <ItemMedia media={option.media} name={option.name} small />
              <View style={shared.grow}>
                <Txt kind="strong">{option.name}</Txt>
                <Txt kind="soft">
                  {option.available
                    ? `${option.available} waiting on the wall`
                    : "None waiting on the wall"}
                </Txt>
                {option.coverLimitPerDay !== null &&
                option.coverLeftToday !== null ? (
                  <Txt kind="soft">
                    {full
                      ? "Fully covered for today. Come back tomorrow."
                      : `${option.coverLeftToday} of ${option.coverLimitPerDay} left to cover today`}
                  </Txt>
                ) : null}
              </View>
              <Txt kind="h2">{usdShort(option.priceCents)}</Txt>
            </PressScale>
          );
        })
      )}
    </>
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
    case "price_changed":
      return "The price of that item just changed. Choose it again to see the new price. You have not been charged.";
    case "cover_limit":
      return "That place has taken as many of those as it can for today. Choose fewer, or something else. You have not been charged.";
    case "item_not_available":
      return "That item is no longer on the wall. Choose another. You have not been charged.";
    case "amount_not_allowed":
      return "That amount is not allowed. Please choose another.";
    default:
      return "Something went wrong on our side. You have not been charged.";
  }
}

const styles = StyleSheet.create({
  faint: { opacity: 0.25 },
  fee: { flexDirection: "row", alignItems: "center", gap: 12 },
  logo: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1.5,
    borderColor: colors.navy,
    backgroundColor: colors.white,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  logoPicture: { width: "100%", height: "100%" },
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
