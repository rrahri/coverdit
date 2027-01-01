import {
  type Gift,
  HANDLE_FORMAT,
  HANDLE_MAX,
  HANDLE_MIN,
  coverdIt,
  initialsOf,
  shortName,
} from "@coverdit/shared";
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
import { StyleSheet, TextInput, View } from "react-native";
import { Art } from "../../components/Art";
import { Avatar } from "../../components/Avatar";
import { AvatarEditor } from "../../components/AvatarEditor";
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

// The public name a person chooses for themselves. No two people share one.
function HandleField({
  handle,
  onSaved,
}: { handle: string | null; onSaved: () => Promise<unknown> }) {
  const [text, setText] = useState(handle ?? "");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const typed = text.trim();
  const changed = typed !== (handle ?? "");
  const fits = typed === "" || HANDLE_FORMAT.test(typed);
  const save = () => {
    setBusy(true);
    setNote(null);
    api
      .setChoices({ handle: typed || null })
      .then(() => onSaved())
      .then(() => setNote(typed ? "Saved." : "Removed."))
      .catch((err: unknown) =>
        setNote(
          err instanceof ApiError && err.code === "handle_taken"
            ? "Someone already has that name. Try another."
            : "That did not save. Check your connection.",
        ),
      )
      .finally(() => setBusy(false));
  };
  return (
    <View style={{ gap: 8 }}>
      <Txt kind="strong">Your public name</Txt>
      <Txt kind="soft">
        Shown on your gifts in place of your first name and last initial.{" "}
        {HANDLE_MIN} to {HANDLE_MAX} letters, numbers or underscores, starting
        with a letter. Nobody else can have the same one.
      </Txt>
      <View style={shared.row}>
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder="Like RosaGives"
          placeholderTextColor={colors.text}
          accessibilityLabel="Your public name"
          autoCapitalize="none"
          autoCorrect={false}
          maxLength={HANDLE_MAX}
          style={[shared.input, shared.grow]}
        />
        <PressScale
          disabled={busy || !changed || !fits}
          onPress={save}
          style={[shared.solid, (busy || !changed || !fits) && shared.off]}
        >
          <Txt kind="strong" style={shared.white}>
            Save
          </Txt>
        </PressScale>
      </View>
      {!fits ? (
        <Txt style={shared.error}>
          Use {HANDLE_MIN} to {HANDLE_MAX} letters, numbers or underscores,
          starting with a letter.
        </Txt>
      ) : note ? (
        <Txt kind="soft" accessibilityLiveRegion="polite">
          {note}
        </Txt>
      ) : null}
    </View>
  );
}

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
        {wall.avatarsEnabled ? (
          <AvatarEditor
            account={account}
            initials={shortInitials(account.name)}
            maxSeconds={wall.avatarMaxVideoSeconds}
            onChanged={refresh}
          />
        ) : (
          <Avatar
            size={72}
            avatar={account.avatar}
            initials={shortInitials(account.name)}
          />
        )}
        <View style={shared.grow}>
          <Txt kind="h1">{account.name ?? "You"}</Txt>
          <Txt kind="soft">{account.email}</Txt>
        </View>
      </View>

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
              ? `On. The feed shows your gifts as "${coverdIt(
                  (wall.handlesEnabled && account.handle) ||
                    shortName(account.name),
                )}", with no amount.`
              : 'Off. The feed shows your gifts as "A neighbor CoverdIt". Only a business you cover something at is told your first name and last initial.'}
          </Txt>
          {wall.handlesEnabled ? (
            <HandleField
              key={account.handle ?? ""}
              handle={account.handle}
              onSaved={refresh}
            />
          ) : null}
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
