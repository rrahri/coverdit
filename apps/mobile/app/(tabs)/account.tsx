import { type Gift, coverdIt, initialsOf, shortName } from "@coverdit/shared";
import {
  HoldToConfirm,
  PressScale,
  RiseIn,
  SkeletonHandoff,
  ToggleSquash,
  colors,
  radius,
} from "@coverdit/ui";
import * as Application from "expo-application";
import { router, useFocusEffect } from "expo-router";
import * as Updates from "expo-updates";
import { useCallback, useState } from "react";
import { StyleSheet, View } from "react-native";
import { Art } from "../../components/Art";
import { Avatar } from "../../components/Avatar";
import { MediaPicker } from "../../components/MediaPicker";
import { NotificationsCard } from "../../components/NotificationsCard";
import { Screen } from "../../components/Screen";
import { Txt } from "../../components/Txt";
import { ApiError, api } from "../../lib/api";
import { useConfig } from "../../lib/config";
import { giftLine } from "../../lib/format";
import { useSession } from "../../lib/session";
import { shared } from "../../lib/styles";

// The letters for someone with no picture, from the name on their account.
const shortInitials = (name: string | null) => {
  const short = shortName(name);
  return short ? initialsOf(short) : null;
};

export default function AccountScreen() {
  const { account, signOut, deleteAccount, refresh } = useSession();
  const [gifts, setGifts] = useState<Gift[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // Someone who works at a business, here only because Coverdit lets them use
  // both sides of the app.
  const manages = account?.persona === "business";
  const { wall } = useConfig().config.settings;
  const { giverFocus } = wall;
  const [saving, setSaving] = useState(false);
  // Someone who has given. Tickets are for claiming, so theirs show only when
  // they hold one.
  const giver =
    giverFocus && Boolean(gifts?.some((gift) => gift.status === "paid"));
  const [holdsTicket, setHoldsTicket] = useState(false);
  useFocusEffect(
    useCallback(() => {
      if (!account || !giver) return;
      let current = true;
      api
        .tickets()
        .then((body) => {
          if (current) setHoldsTicket(body.tickets.length > 0);
        })
        .catch(() => {});
      return () => {
        current = false;
      };
    }, [account, giver]),
  );

  // Each visit, so a gift just made shows up once Stripe confirms it.
  useFocusEffect(
    useCallback(() => {
      if (!account) return setGifts(null);
      let current = true;
      api
        .gifts()
        .then((body) => {
          if (!current) return;
          setGifts(body.gifts);
          setFailed(false);
        })
        .catch(() => {
          if (current) setFailed(true);
        });
      return () => {
        current = false;
      };
    }, [account]),
  );

  if (!account) {
    return (
      <Screen>
        <Txt kind="h1">You</Txt>
        <Txt>
          You don't need an account to find help. Sign in to give and to keep
          your receipts.
        </Txt>
        <PressScale
          onPress={() => router.push("/welcome")}
          style={styles.button}
        >
          <Txt kind="strong" style={{ color: colors.white }}>
            Sign in
          </Txt>
        </PressScale>
        <PressScale
          onPress={() => router.push("/business")}
          accessibilityRole="link"
          style={styles.outline}
        >
          <Txt kind="strong">Sign up your business</Txt>
        </PressScale>
        <AppVersion />
      </Screen>
    );
  }
  return (
    <Screen>
      <View style={shared.row}>
        <Avatar
          size={72}
          avatar={account.avatar}
          initials={shortInitials(account.name)}
        />
        <View style={shared.grow}>
          <Txt kind="h1">{account.name ?? "You"}</Txt>
          <Txt kind="soft">{account.email}</Txt>
        </View>
      </View>
      {wall.avatarsEnabled ? (
        <View style={[shared.card, { gap: 10 }]}>
          <Txt kind="strong">Your picture</Txt>
          <Txt kind="soft">
            A photo, or a video of up to {wall.avatarMaxVideoSeconds} seconds
            that plays silently in a loop. It is shown with your name: to a
            business you cover something at, and in the feed if you switch that
            on below.
          </Txt>
          <MediaPicker
            name="yourself"
            disabled={saving}
            maxSeconds={wall.avatarMaxVideoSeconds}
            onPick={(file) => {
              setSaving(true);
              setProblem(null);
              api
                .setAvatar(file.uri, file.type)
                .then(() => refresh())
                .catch((err: unknown) =>
                  setProblem(
                    err instanceof ApiError && err.code === "media_too_big"
                      ? "That file is too big. Try a shorter video or a smaller photo."
                      : "Your picture was not saved. Check your connection and try again.",
                  ),
                )
                .finally(() => setSaving(false));
            }}
          />
          {account.avatar ? (
            <PressScale
              disabled={saving}
              onPress={() => {
                setSaving(true);
                api
                  .removeAvatar()
                  .then(() => refresh())
                  .catch(() => setProblem("That did not save. Try again."))
                  .finally(() => setSaving(false));
              }}
              style={[shared.outline, saving && shared.off]}
            >
              <Txt kind="strong">Remove my picture</Txt>
            </PressScale>
          ) : null}
          {saving ? <Txt kind="soft">Saving…</Txt> : null}
        </View>
      ) : null}

      {manages ? (
        <PressScale
          onPress={() => router.push("/manage")}
          accessibilityRole="link"
          style={styles.button}
        >
          <Txt kind="strong" style={{ color: colors.white }}>
            Your business
          </Txt>
        </PressScale>
      ) : null}
      {giver ? (
        <PressScale
          onPress={() => router.navigate("/map")}
          accessibilityRole="link"
          style={styles.outline}
        >
          <Txt kind="strong">I need something</Txt>
        </PressScale>
      ) : null}
      {!giver || holdsTicket ? (
        <PressScale
          onPress={() => router.push("/tickets")}
          accessibilityRole="link"
          style={styles.outline}
        >
          <Txt kind="strong">Your tickets</Txt>
        </PressScale>
      ) : null}

      <NotificationsCard business={manages} />

      {wall.feedEnabled ? (
        <View style={[shared.card, { gap: 10 }]}>
          <View style={shared.row}>
            <Txt kind="strong" style={shared.grow}>
              Show my name on my gifts
            </Txt>
            <ToggleSquash
              label="Show my name on my gifts in the feed"
              value={account.showInFeed}
              disabled={saving}
              onChange={(showInFeed) => {
                setSaving(true);
                api
                  .setChoices({ showInFeed })
                  .then(() => refresh())
                  .catch(() =>
                    setProblem("That did not save. Check your connection."),
                  )
                  .finally(() => setSaving(false));
              }}
            />
          </View>
          <Txt kind="soft" accessibilityLiveRegion="polite">
            {account.showInFeed
              ? `On. The feed shows your gifts as "${coverdIt(shortName(account.name))}", with no amount.`
              : 'Off. The feed shows your gifts as "A neighbor CoverdIt". Only a business you cover something at is told your first name and last initial.'}
          </Txt>
        </View>
      ) : null}

      <Txt kind="h2">Your gifts</Txt>
      {failed && !gifts ? (
        <Txt>We couldn't load your gifts. Check your connection.</Txt>
      ) : (
        <SkeletonHandoff loading={gifts === null} rows={2} rowHeight={64}>
          {gifts?.length ? (
            gifts.map((gift, i) => (
              <RiseIn key={gift.id} order={i} style={styles.gift}>
                <Art name="gift" size={38} />
                <View style={styles.grow}>
                  <Txt kind="strong">{giftLine(gift)}</Txt>
                  <Txt kind="soft">
                    {new Date(gift.createdAt).toLocaleDateString()}
                    {gift.status === "refunded" ? ", refunded" : ""}
                  </Txt>
                </View>
              </RiseIn>
            ))
          ) : (
            <Txt kind="soft">Your first gift will show up here.</Txt>
          )}
        </SkeletonHandoff>
      )}

      <PressScale
        onPress={() => router.push("/business")}
        accessibilityRole="link"
        style={styles.outline}
      >
        <Txt kind="strong">Add your business</Txt>
      </PressScale>
      <PressScale onPress={() => void signOut()} style={styles.outline}>
        <Txt kind="strong">Sign out</Txt>
      </PressScale>

      <Txt kind="h2" style={styles.apart}>
        Delete your account
      </Txt>
      <Txt kind="soft">
        This removes your name, email and sign-in for good. Records of past
        gifts stay in our books without your name.
      </Txt>
      <HoldToConfirm
        label="Hold to delete my account"
        onConfirm={() => {
          setProblem(null);
          deleteAccount().catch(() =>
            setProblem("Your account was not deleted. Try again."),
          );
        }}
      />
      {problem ? <Txt style={{ color: colors.error }}>{problem}</Txt> : null}
      <AppVersion />
    </Screen>
  );
}

// Which build and which over-the-air update this phone is running. Useful when someone
// reports a problem.
function AppVersion() {
  const { currentlyRunning, isUpdatePending } = Updates.useUpdates();
  return (
    <View style={styles.version}>
      {isUpdatePending ? (
        <PressScale
          onPress={() => void Updates.reloadAsync().catch(() => {})}
          style={styles.outline}
        >
          <Txt kind="strong">A new version is ready. Restart</Txt>
        </PressScale>
      ) : null}
      <Txt kind="soft">
        Version {Application.nativeApplicationVersion ?? "dev"} (
        {Application.nativeBuildVersion ?? "0"})
        {currentlyRunning.updateId
          ? `, update ${currentlyRunning.updateId.slice(0, 8)}`
          : ""}
      </Txt>
    </View>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: 56,
    borderRadius: radius,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.navy,
  },
  outline: {
    minHeight: 54,
    borderRadius: radius,
    borderWidth: 1.5,
    borderColor: colors.navy,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 16,
  },
  gift: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    minHeight: 64,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  grow: { flex: 1 },
  apart: { marginTop: 20 },
  version: { marginTop: 20, gap: 12 },
});
