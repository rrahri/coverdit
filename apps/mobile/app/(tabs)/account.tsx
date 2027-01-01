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
import { useSide } from "../../lib/side";
import { shared } from "../../lib/styles";

// The letters for someone with no picture, from the name on their account.
const shortInitials = (name: string | null) => {
  const short = shortName(name);
  return short ? initialsOf(short) : null;
};

// The public name a person chooses for themselves, shown as one line by
// their picture. Tapping it opens a small editor in the same place. No two
// people share a name.
function Handle({
  handle,
  onSaved,
}: { handle: string | null; onSaved: () => Promise<unknown> }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(handle ?? "");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const typed = text.trim();
  const fits = typed === "" || HANDLE_FORMAT.test(typed);
  const save = () => {
    if (typed === (handle ?? "")) return setEditing(false);
    setBusy(true);
    setNote(null);
    api
      .setChoices({ handle: typed || null })
      .then(() => onSaved())
      .then(() => setEditing(false))
      .catch((err: unknown) =>
        setNote(
          err instanceof ApiError && err.code === "handle_taken"
            ? "Someone already has that name. Try another."
            : "That did not save. Check your connection.",
        ),
      )
      .finally(() => setBusy(false));
  };
  if (!editing) {
    return (
      <PressScale
        accessibilityRole="button"
        accessibilityLabel={
          handle
            ? `Your public name is ${handle}. Change it`
            : "Add a public name"
        }
        onPress={() => {
          setText(handle ?? "");
          setNote(null);
          setEditing(true);
        }}
        style={styles.handle}
      >
        <Txt kind="strong" style={styles.link}>
          {handle ?? "Add a public name"}
        </Txt>
        <Txt kind="soft">{handle ? "Edit" : ""}</Txt>
      </PressScale>
    );
  }
  return (
    <View style={{ gap: 6 }}>
      <View style={shared.row}>
        <TextInput
          value={text}
          onChangeText={setText}
          autoFocus
          placeholder="Like RosaGives"
          placeholderTextColor={colors.text}
          accessibilityLabel="Your public name"
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="done"
          onSubmitEditing={() => fits && save()}
          maxLength={HANDLE_MAX}
          style={[shared.input, shared.grow]}
        />
        <PressScale
          disabled={busy || !fits}
          onPress={save}
          style={[styles.small, (busy || !fits) && shared.off]}
        >
          <Txt kind="strong" style={shared.white}>
            Save
          </Txt>
        </PressScale>
      </View>
      <Txt
        kind="soft"
        style={(!fits || note) && shared.error}
        accessibilityLiveRegion="polite"
      >
        {note ??
          `${HANDLE_MIN} to ${HANDLE_MAX} letters, numbers or underscores, starting with a letter. Shown on your gifts. Leave it empty to have none.`}
      </Txt>
      <PressScale onPress={() => setEditing(false)}>
        <Txt kind="soft" style={styles.link}>
          Cancel
        </Txt>
      </PressScale>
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
  const { side, kept, choose } = useSide();
  const giver =
    side === "give" ||
    (giverFocus && Boolean(gifts?.some((gift) => gift.status === "paid")));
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
          {wall.handlesEnabled && side !== "need" ? (
            <Handle
              key={account.handle ?? ""}
              handle={account.handle}
              onSaved={refresh}
            />
          ) : null}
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
      {side === "need" || !giver || holdsTicket ? (
        <PressScale
          onPress={() =>
            side === "need" ? router.navigate("/held") : router.push("/tickets")
          }
          accessibilityRole="link"
          style={styles.outline}
        >
          <Txt kind="strong">Your tickets</Txt>
        </PressScale>
      ) : null}

      {/* Someone here to find something is shown nothing about giving. */}
      {side === "need" ? null : <Txt kind="h2">Your gifts</Txt>}
      {side === "need" ? null : failed && !gifts ? (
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
                  {gift.thanks.map((words, index) => (
                    <Txt
                      // The same words can come twice, from two people.
                      // biome-ignore lint/suspicious/noArrayIndexKey: the list never reorders
                      key={index}
                      kind="strong"
                    >
                      Whoever picked it up says: "{words}"
                    </Txt>
                  ))}
                </View>
              </RiseIn>
            ))
          ) : (
            <Txt kind="soft">Your first gift will show up here.</Txt>
          )}
        </SkeletonHandoff>
      )}

      <NotificationsCard business={manages} />

      {wall.feedEnabled && side !== "need" ? (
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
        </View>
      ) : null}

      <View style={styles.more}>
        {side === "need" ? (
          <PressScale
            onPress={() => {
              void choose("give");
              router.navigate("/");
            }}
            accessibilityRole="link"
            accessibilityHint="Changes the app to the side for giving"
            style={styles.line}
          >
            <Txt style={shared.grow}>I want to give</Txt>
            <Txt kind="soft">›</Txt>
          </PressScale>
        ) : giver ? (
          <PressScale
            onPress={() => {
              void choose("need");
              // Kept on the account, home becomes the side for finding
              // something. Otherwise it lasts while the app is open.
              router.navigate(kept ? "/" : "/map");
            }}
            accessibilityRole="link"
            style={styles.line}
          >
            <Txt style={shared.grow}>I need something</Txt>
            <Txt kind="soft">›</Txt>
          </PressScale>
        ) : null}
        {side === "need" ? null : (
          <PressScale
            onPress={() => router.push("/business")}
            accessibilityRole="link"
            style={styles.line}
          >
            <Txt style={shared.grow}>
              {manages ? "Add another business" : "I have a business"}
            </Txt>
            <Txt kind="soft">›</Txt>
          </PressScale>
        )}
        <PressScale
          onPress={() => void signOut()}
          style={[styles.line, styles.last]}
        >
          <Txt style={shared.grow}>Sign out</Txt>
        </PressScale>
      </View>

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
  handle: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 32,
  },
  link: { color: colors.teal },
  small: {
    minHeight: 48,
    paddingHorizontal: 16,
    borderRadius: radius,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.navy,
  },
  more: {
    marginTop: 8,
    borderTopWidth: 1,
    borderTopColor: colors.line,
  },
  line: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 52,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  last: { borderBottomWidth: 0 },
  apart: { marginTop: 20 },
  version: { marginTop: 20, gap: 12 },
});
