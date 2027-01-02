import { type ManagedWall, ticketCodeFrom } from "@coverdit/shared";
import { PressScale, colors, radius, useMotion } from "@coverdit/ui";
import { CameraView, useCameraPermissions } from "expo-camera";
import { Image } from "expo-image";
import { router } from "expo-router";
import { useEffect, useRef, useState } from "react";
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api, privateImage } from "../lib/api";
import { useConfig } from "../lib/config";
import { shared } from "../lib/styles";
import { HoldActions } from "./Approval";
import { Avatar } from "./Avatar";
import { pickLogo, problemText } from "./BusinessParts";
import { ItemMedia } from "./ItemMedia";
import { Txt } from "./Txt";

type Hold = ManagedWall["holds"][number];
type Run = (action: () => Promise<unknown>) => Promise<boolean>;

// The time now, refreshed often enough for a countdown in minutes.
export function useNow(everyMs = 15_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}

// A time of day a counter can read at a glance.
const time = (iso: string) =>
  new Date(iso).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });

const minutes = (n: number) =>
  n >= 60
    ? `${Math.floor(n / 60)} hr${n % 60 ? ` ${n % 60} min` : ""}`
    : `${n} min`;

// What the countdown on a held item says, and how urgent it is: when they
// said they would come, else how long the item is still held for them.
export function countdown(hold: Hold, now: number, warnMinutes: number) {
  const left = Math.max(
    0,
    Math.ceil((new Date(hold.expiresAt).getTime() - now) / 60_000),
  );
  const due = hold.pickupAt
    ? Math.ceil((new Date(hold.pickupAt).getTime() - now) / 60_000)
    : null;
  const tone: "calm" | "soon" | "late" =
    left <= Math.ceil(warnMinutes / 2)
      ? "late"
      : left <= warnMinutes || (due !== null && due <= 0)
        ? "soon"
        : "calm";
  const headline =
    due === null
      ? `Held for ${minutes(left)} more`
      : due > 0
        ? `Coming in ${minutes(due)}`
        : "Due now";
  const detail =
    due === null
      ? `Until ${time(hold.expiresAt)}`
      : `Said ${time(hold.pickupAt ?? hold.expiresAt)}. Held ${minutes(left)} more, until ${time(hold.expiresAt)}`;
  return { headline, detail, tone };
}

const TONE = {
  calm: { backgroundColor: colors.mist, color: colors.navy },
  soon: { backgroundColor: colors.cream, color: colors.navy },
  late: { backgroundColor: colors.error, color: colors.white },
} as const;

const initialsOf = (name: string | null, email: string | null) =>
  (name ?? email ?? "")
    .split(/[\s@.]+/)
    .filter(Boolean)
    .map((word) => word[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

// The slim top of the Today screen: the logo, small, beside the name. For
// someone who may change the logo it opens the You tab, where that is done.
export function TodayHeader({
  wall,
  reload,
}: { wall: ManagedWall; reload: () => Promise<void> }) {
  const { logoUploadEnabled } = useConfig().config.settings.business;
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // With no logo yet, the empty spot adds one here; changing one is on You.
  const adds = !wall.logoUrl && logoUploadEnabled;
  const add = async () => {
    setProblem(null);
    setBusy(true);
    try {
      if (await pickLogo(wall.id)) await reload();
    } catch (err) {
      setProblem(problemText(err));
    } finally {
      setBusy(false);
    }
  };
  const logo = wall.logoUrl ? (
    <Image
      source={privateImage(wall.logoUrl)}
      accessibilityIgnoresInvertColors
      contentFit="cover"
      style={styles.logo}
    />
  ) : (
    <View style={[styles.logo, styles.noLogo, busy && shared.off]}>
      <Txt kind="strong" style={shared.white}>
        {wall.can.logo && adds ? "+" : wall.name.slice(0, 1).toUpperCase()}
      </Txt>
    </View>
  );
  const left = wall.can.items
    ? wall.checklist.filter((step) => !step.done).length
    : 0;
  return (
    <View style={{ gap: 8 }}>
      <View style={shared.row}>
        {wall.can.logo ? (
          <PressScale
            accessibilityRole="button"
            accessibilityLabel={
              adds ? "Add your logo" : "Change your logo, on the You tab"
            }
            disabled={busy}
            onPress={() =>
              adds ? void add() : router.push("/(business)/profile")
            }
          >
            {logo}
          </PressScale>
        ) : (
          logo
        )}
        <View style={shared.grow}>
          <Txt kind="h2" accessibilityRole="header">
            {wall.name}
          </Txt>
          {wall.storeNumber ? <Txt kind="soft">{wall.storeNumber}</Txt> : null}
          {wall.can.logo && adds ? (
            <Txt kind="soft">
              {busy ? "Sending…" : "Tap + to add your logo"}
            </Txt>
          ) : null}
        </View>
      </View>
      {problem ? <Txt style={shared.error}>{problem}</Txt> : null}
      {left > 0 ? (
        <PressScale
          accessibilityRole="link"
          onPress={() => router.push("/(business)/profile")}
          style={styles.steps}
        >
          <Txt kind="strong" style={shared.grow}>
            Getting started: {left === 1 ? "1 step left" : `${left} steps left`}
          </Txt>
          <Txt kind="strong">See</Txt>
        </PressScale>
      ) : null}
    </View>
  );
}

// One claimed item waiting at the counter: what it is, in a picture, when they
// are coming, who it is for, and the button that hands it over.
export function HoldCard({
  wall,
  hold,
  now,
  run,
  onHandOver,
}: {
  wall: ManagedWall;
  hold: Hold;
  now: number;
  run: Run;
  onHandOver: () => void;
}) {
  const { claimWarnMinutes } = useConfig().config.settings.business;
  const item = wall.items.find((one) => one.id === hold.itemId);
  const { headline, detail, tone } = countdown(hold, now, claimWarnMinutes);
  const claimer = hold.claimer;
  const who = claimer
    ? [claimer.name, claimer.email].filter(Boolean).join(", ")
    : "A guest";
  return (
    <View
      style={styles.card}
      accessible={false}
      accessibilityLabel={`${hold.itemName}. ${headline}. For ${who}.`}
    >
      {item?.media ? (
        <ItemMedia media={item.media} name={hold.itemName} own />
      ) : null}
      <View style={styles.body}>
        <Txt kind="h2">{hold.itemName}</Txt>
        <View
          style={[
            styles.clock,
            { backgroundColor: TONE[tone].backgroundColor },
          ]}
          accessibilityLiveRegion="polite"
        >
          <Txt kind="h2" style={{ color: TONE[tone].color }}>
            {headline}
          </Txt>
          <Txt style={{ color: TONE[tone].color }}>{detail}</Txt>
        </View>
        <View style={shared.row}>
          <Avatar
            size={40}
            initials={claimer ? initialsOf(claimer.name, claimer.email) : null}
          />
          <View style={shared.grow}>
            <Txt kind="strong">{who}</Txt>
            {hold.claimedAt ? (
              <Txt kind="soft">Claimed {time(hold.claimedAt)}</Txt>
            ) : null}
          </View>
        </View>
        <PressScale
          accessibilityRole="button"
          accessibilityLabel={`Hand over ${hold.itemName}`}
          onPress={onHandOver}
          style={shared.solid}
        >
          <Txt kind="strong" style={shared.white}>
            Hand over
          </Txt>
        </PressScale>
        <HoldActions wall={wall} hold={hold} run={run} />
      </View>
    </View>
  );
}

// With nothing claimed: what is covered and waiting on the wall.
export function NothingHeld({ wall }: { wall: ManagedWall }) {
  const waiting = wall.items.filter((item) => item.available > 0);
  return (
    <View style={[shared.card, { gap: 10 }]}>
      <Txt kind="h2">Nobody is on their way</Txt>
      <Txt kind="soft">
        {waiting.length
          ? "A claimed item shows here with its pickup time. Covered and waiting on your wall:"
          : "A claimed item shows here with its pickup time. Nothing is covered on your wall right now."}
      </Txt>
      {waiting.map((item) => (
        <View key={item.id} style={shared.row}>
          <ItemMedia media={item.media} name={item.name} small own />
          <Txt kind="strong" style={shared.grow}>
            {item.name}
          </Txt>
          <Txt kind="strong">{item.available}</Txt>
        </View>
      ))}
    </View>
  );
}

// The latest hand-overs, small, under everything else.
export function HandedOver({ wall }: { wall: ManagedWall }) {
  if (!wall.handedOver.length) return null;
  return (
    <View style={{ gap: 2 }}>
      <Txt kind="strong">Handed over lately</Txt>
      {wall.handedOver.map((one) => (
        <View key={one.id} style={styles.handed}>
          <View style={shared.row}>
            <Txt kind="strong" style={shared.grow}>
              {one.itemName}
            </Txt>
            <Txt kind="soft">{time(one.handedAt)}</Txt>
          </View>
          {one.thanks ? <Txt>They said: "{one.thanks}"</Txt> : null}
        </View>
      ))}
    </View>
  );
}

// Handing over: the camera reads the code on the person's ticket. Typing the
// code is the backup for when scanning does not work.
export function HandOverSheet({
  wall,
  open,
  onClose,
  onDone,
}: {
  wall: ManagedWall;
  open: boolean;
  onClose: () => void;
  onDone: (itemName: string) => void;
}) {
  const insets = useSafeAreaInsets();
  const { success } = useMotion();
  const { scanEnabled } = useConfig().config.settings.wall;
  const [permission, askPermission] = useCameraPermissions();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const reading = useRef(false);

  // Each time it opens: a clean start, and the camera asked for once.
  const asked = useRef(false);
  useEffect(() => {
    if (!open) return;
    reading.current = false;
    setCode("");
    setProblem(null);
    if (scanEnabled && !permission?.granted && !asked.current) {
      asked.current = true;
      void askPermission().catch(() => null);
    }
  }, [open, scanEnabled, permission?.granted, askPermission]);

  const handOver = async (given: string) => {
    setProblem(null);
    setBusy(true);
    try {
      const { itemName } = await api.handOver(wall.id, given);
      success();
      onDone(itemName);
    } catch (err) {
      setProblem(problemText(err));
      // Ready for another try with the camera.
      reading.current = false;
    } finally {
      setBusy(false);
    }
  };
  const scanned = ({ data }: { data: string }) => {
    // The camera reports the same code many times a second; act on the first.
    if (reading.current) return;
    const found = ticketCodeFrom(data);
    if (!found) return;
    reading.current = true;
    void handOver(found);
  };
  const typed = code.trim();

  return (
    <Modal
      visible={open}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={[
          styles.sheet,
          { paddingBottom: insets.bottom + 16, paddingTop: 20 },
        ]}
      >
        <View style={shared.row}>
          <Txt kind="h2" style={shared.grow}>
            Hand over
          </Txt>
          <PressScale
            accessibilityRole="button"
            onPress={onClose}
            style={styles.close}
          >
            <Txt kind="strong">Close</Txt>
          </PressScale>
        </View>
        {scanEnabled ? (
          permission?.granted ? (
            <>
              <CameraView
                style={styles.camera}
                facing="back"
                barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
                onBarcodeScanned={busy ? undefined : scanned}
              />
              <Txt kind="soft" accessibilityLiveRegion="polite">
                {busy
                  ? "Checking the code…"
                  : "Point the camera at the square code on their ticket."}
              </Txt>
            </>
          ) : (
            <View style={shared.notice}>
              <Txt style={shared.grow}>
                The camera is off for Coverdit. Turn it on in Settings to scan,
                or type the code below.
              </Txt>
            </View>
          )
        ) : null}
        {problem ? (
          <Txt style={shared.error} accessibilityLiveRegion="assertive">
            {problem}
          </Txt>
        ) : null}
        <Txt kind="soft">
          {scanEnabled
            ? "If scanning does not work, type the code on their ticket:"
            : "Type the code on their ticket:"}
        </Txt>
        <View style={shared.row}>
          <TextInput
            value={code}
            onChangeText={(text) => setCode(text.toUpperCase())}
            placeholder="Their code"
            placeholderTextColor={colors.text}
            accessibilityLabel="The code on the person's ticket"
            autoCapitalize="characters"
            autoCorrect={false}
            maxLength={8}
            style={[shared.input, shared.grow]}
          />
          <PressScale
            disabled={busy || typed.length < 4}
            accessibilityRole="button"
            onPress={() => void handOver(typed)}
            style={[shared.solid, (busy || typed.length < 4) && shared.off]}
          >
            <Txt kind="strong" style={shared.white}>
              Hand over
            </Txt>
          </PressScale>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

// The one button always under the thumb, whatever is on the screen above it.
export function ScanBar({ onPress }: { onPress: () => void }) {
  const { scanEnabled } = useConfig().config.settings.wall;
  return (
    <View style={styles.bar}>
      <PressScale
        accessibilityRole="button"
        onPress={onPress}
        style={[shared.solid, { minHeight: 56 }]}
      >
        <Txt kind="strong" style={shared.white}>
          {scanEnabled ? "Scan a ticket" : "Enter a ticket's code"}
        </Txt>
      </PressScale>
    </View>
  );
}

const styles = StyleSheet.create({
  logo: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.mist,
  },
  noLogo: {
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.navy,
  },
  steps: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: radius,
    backgroundColor: colors.cream,
  },
  card: {
    borderRadius: radius,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
    overflow: "hidden",
  },
  body: { gap: 12, padding: 14 },
  clock: { gap: 2, padding: 12, borderRadius: radius },
  handed: {
    gap: 2,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: colors.line,
  },
  sheet: {
    flex: 1,
    gap: 14,
    paddingHorizontal: 22,
    backgroundColor: colors.white,
  },
  close: { minHeight: 44, justifyContent: "center", paddingHorizontal: 8 },
  camera: { flex: 1, minHeight: 220, borderRadius: radius, overflow: "hidden" },
  bar: {
    paddingHorizontal: 22,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: colors.line,
    backgroundColor: colors.white,
  },
});
