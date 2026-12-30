import { PressScale } from "@coverdit/ui";
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { AppState, Linking, View } from "react-native";
import { useConfig } from "../lib/config";
import {
  type PushState,
  pushState,
  turnOffPush,
  turnOnPush,
} from "../lib/notifications";
import { shared } from "../lib/styles";
import { Txt } from "./Txt";

// Lets someone turn notifications on or off. The phone's own question is only
// asked after a tap here, never when the app opens.
export function NotificationsCard({
  business = false,
}: {
  // Whether this person manages a business's wall, which changes what they hear about.
  business?: boolean;
}) {
  const { notifications } = useConfig().config.settings;
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const check = useCallback(() => {
    pushState()
      .then(setState)
      .catch(() => setState("unavailable"));
  }, []);
  useFocusEffect(check);
  // Coming back from the phone's Settings.
  useEffect(() => {
    const listener = AppState.addEventListener("change", (next) => {
      if (next === "active") check();
    });
    return () => listener.remove();
  }, [check]);

  if (!notifications.enabled || !state || state === "unavailable") {
    // Shown once after a failed try, so the tap does not seem to do nothing.
    return failed ? (
      <Txt kind="soft" accessibilityLiveRegion="polite">
        Notifications are not available on this phone yet.
      </Txt>
    ) : null;
  }

  const about = business
    ? "Hear when someone claims or covers an item at your business, and when something you covered is picked up."
    : "Hear when something you covered is picked up.";
  const change = async (action: () => Promise<PushState>) => {
    setBusy(true);
    const next = await action().catch(() => "unavailable" as const);
    setFailed(next === "unavailable");
    setState(next);
    setBusy(false);
  };

  return (
    <View style={[shared.card, { gap: 10 }]}>
      <Txt kind="strong">Notifications</Txt>
      {state === "on" ? (
        <>
          <Txt kind="soft" accessibilityLiveRegion="polite">
            On for this phone. {about}
          </Txt>
          <PressScale
            disabled={busy}
            onPress={() => void change(turnOffPush)}
            style={[shared.outline, busy && shared.off]}
          >
            <Txt kind="strong">Turn off notifications</Txt>
          </PressScale>
        </>
      ) : state === "blocked" ? (
        <>
          <Txt kind="soft">
            Notifications are off for Coverdit in this phone's Settings. {about}
          </Txt>
          <PressScale
            accessibilityRole="link"
            onPress={() => void Linking.openSettings()}
            style={shared.outline}
          >
            <Txt kind="strong">Open Settings</Txt>
          </PressScale>
        </>
      ) : (
        <>
          <Txt kind="soft">{about}</Txt>
          <PressScale
            disabled={busy}
            onPress={() => void change(turnOnPush)}
            style={[shared.solid, busy && shared.off]}
          >
            <Txt kind="strong" style={shared.white}>
              Turn on notifications
            </Txt>
          </PressScale>
        </>
      )}
    </View>
  );
}
