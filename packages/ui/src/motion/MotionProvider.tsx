import * as Haptics from "expo-haptics";
import { type ReactNode, createContext, useContext, useMemo } from "react";
import { useReducedMotion } from "react-native-reanimated";

export interface MotionSettings {
  enabled: boolean;
  // 1 is the designed speed; 2 takes twice as long.
  speed: number;
  haptics: boolean;
  // How far things move: "calm" less, "lively" more. Left out means as designed.
  style?: "calm" | "standard" | "lively";
}

const AMOUNT = { calm: 0.6, standard: 1, lively: 1.4 } as const;

interface Motion {
  // False when the phone asks for reduced motion or an admin has switched motion off.
  // Components then change at once instead of moving.
  animate: boolean;
  // A designed duration in milliseconds, scaled by the admin's speed setting.
  ms: (duration: number) => number;
  // A share of a designed distance or scale change, from the admin's style.
  amount: number;
  // A light tap you can feel, for a choice or a press that did something.
  tick: () => void;
  // A stronger pattern for the end of something that matters.
  success: () => void;
}

const still: Motion = {
  animate: false,
  ms: () => 0,
  amount: 1,
  tick: () => {},
  success: () => {},
};
const MotionContext = createContext<Motion>(still);

// Reads the phone's reduced-motion choice and the admin's settings once, so every
// component below obeys both.
export function MotionProvider({
  settings,
  children,
}: {
  settings: MotionSettings;
  children: ReactNode;
}) {
  const reduced = useReducedMotion();
  const { enabled, speed, haptics, style } = settings;
  const value = useMemo<Motion>(() => {
    const animate = enabled && !reduced;
    // A phone without a vibration motor rejects these; that is fine to ignore.
    const quiet = () => {};
    return {
      animate,
      ms: (duration) => (animate ? duration * speed : 0),
      amount: AMOUNT[style ?? "standard"],
      tick: haptics ? () => void Haptics.selectionAsync().catch(quiet) : quiet,
      success: haptics
        ? () =>
            void Haptics.notificationAsync(
              Haptics.NotificationFeedbackType.Success,
            ).catch(quiet)
        : quiet,
    };
  }, [enabled, speed, haptics, style, reduced]);
  return (
    <MotionContext.Provider value={value}>{children}</MotionContext.Provider>
  );
}

export const useMotion = () => useContext(MotionContext);
