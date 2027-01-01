import { PressScale } from "@coverdit/ui";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { useConfig } from "../lib/config";
import { shared } from "../lib/styles";
import { Txt } from "./Txt";

// How many times it tries by itself before leaving it to the button.
const TRIES = 4;
const LONGEST = 60;

// Something did not load. It says so, counts down and tries again by itself,
// waiting twice as long each time, and always offers a button to try now. With
// the admin's switch off it is the words and the button.
export function LoadFailed({
  message,
  onRetry,
}: { message: string; onRetry: () => void }) {
  const { retryCountdown, retrySeconds } = useConfig().config.settings.loading;
  const [tries, setTries] = useState(0);
  const counting = retryCountdown && tries < TRIES;
  const wait = Math.min(LONGEST, retrySeconds * 2 ** tries);
  const [left, setLeft] = useState(wait);
  const retry = useRef(onRetry);
  retry.current = onRetry;
  useEffect(() => {
    if (!counting) return;
    let remaining = wait;
    setLeft(remaining);
    const tick = setInterval(() => {
      remaining -= 1;
      if (remaining > 0) return setLeft(remaining);
      clearInterval(tick);
      setLeft(0);
      retry.current();
      setTries((done) => done + 1);
    }, 1000);
    return () => clearInterval(tick);
  }, [counting, wait]);
  return (
    <View style={{ gap: 10 }}>
      <Txt accessibilityLiveRegion="polite">{message}</Txt>
      {counting && left > 0 ? (
        // The seconds are for the eye; a screen reader is told once, above.
        <Txt
          kind="soft"
          accessibilityElementsHidden
          importantForAccessibility="no"
        >
          Trying again in {left}…
        </Txt>
      ) : null}
      <PressScale
        accessibilityRole="button"
        onPress={() => {
          setTries((done) => done + 1);
          onRetry();
        }}
        style={shared.outline}
      >
        <Txt kind="strong">Try now</Txt>
      </PressScale>
    </View>
  );
}
