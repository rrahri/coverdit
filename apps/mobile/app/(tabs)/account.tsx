import type { Gift } from "@coverdit/shared";
import {
  HoldToConfirm,
  PressScale,
  RiseIn,
  SkeletonHandoff,
  colors,
  radius,
} from "@coverdit/ui";
import * as Application from "expo-application";
import { router, useFocusEffect } from "expo-router";
import * as Updates from "expo-updates";
import { useCallback, useState } from "react";
import { StyleSheet, View } from "react-native";
import { Art } from "../../components/Art";
import { NotificationsCard } from "../../components/NotificationsCard";
import { Screen } from "../../components/Screen";
import { Txt } from "../../components/Txt";
import { api } from "../../lib/api";
import { usd } from "../../lib/format";
import { useSession } from "../../lib/session";

export default function AccountScreen() {
  const { account, signOut, deleteAccount } = useSession();
  const [gifts, setGifts] = useState<Gift[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // Whether an admin has let this account manage a business's wall.
  const [manages, setManages] = useState(false);

  // Each visit, so a gift just made shows up once Stripe confirms it.
  useFocusEffect(
    useCallback(() => {
      if (!account) {
        setManages(false);
        return setGifts(null);
      }
      let current = true;
      api
        .myWalls()
        .then((body) => {
          if (current) setManages(body.walls.length + body.pending.length > 0);
        })
        .catch(() => {});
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
      <Txt kind="h1">{account.name ?? "You"}</Txt>
      <Txt kind="soft">{account.email}</Txt>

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
      <PressScale
        onPress={() => router.push("/tickets")}
        accessibilityRole="link"
        style={styles.outline}
      >
        <Txt kind="strong">Your tickets</Txt>
      </PressScale>

      <NotificationsCard business={manages} />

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
                  <Txt kind="strong">
                    {gift.itemName
                      ? `${gift.quantity} × ${gift.itemName}, ${usd(gift.giftCents)}`
                      : usd(gift.giftCents)}
                  </Txt>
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
        <Txt kind="strong">Sign up your business</Txt>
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
