import * as Updates from "expo-updates";
import { useEffect, useRef } from "react";
import { AppState } from "react-native";

const EVERY_MS = 15 * 60_000;

// Looks for an over-the-air update when the app comes back to the front, and downloads
// it quietly. It takes effect the next time the app starts, so nobody is interrupted in
// the middle of something. The Account screen offers a restart for the impatient.
export function useOtaUpdates() {
  const last = useRef(Date.now());
  useEffect(() => {
    if (!Updates.isEnabled) return;
    const listener = AppState.addEventListener("change", async (state) => {
      if (state !== "active" || Date.now() - last.current < EVERY_MS) return;
      last.current = Date.now();
      try {
        const { isAvailable } = await Updates.checkForUpdateAsync();
        if (isAvailable) await Updates.fetchUpdateAsync();
      } catch {
        // Offline, or the server is unreachable. The next return to the app tries again.
      }
    });
    return () => listener.remove();
  }, []);
}
