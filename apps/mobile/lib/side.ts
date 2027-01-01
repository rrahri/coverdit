import type { Intent } from "@coverdit/shared";
import { useCallback } from "react";
import { api } from "./api";
import { useConfig } from "./config";
import { setNeedMode } from "./needMode";
import { useSession } from "./session";

// Which side of the app a signed-in neighbor sees: the one for finding and
// claiming something ("need") or the one for giving ("give"). It is their own
// choice, kept on their account. Null when they have not chosen, are signed
// out, run a business, or an admin has switched the choice off.
export function useSide(): {
  side: Intent | null;
  // Whether a choice made now is kept on the account.
  kept: boolean;
  choose: (intent: Intent) => Promise<void>;
} {
  const { account, refresh } = useSession();
  const { intentEnabled } = useConfig().config.settings.wall;
  const kept = intentEnabled && account?.persona === "neighbor";
  const choose = useCallback(
    async (intent: Intent) => {
      setNeedMode(intent === "need");
      if (!kept) return;
      // Offline: the choice still holds while the app is open.
      await api
        .setChoices({ intent })
        .then(() => refresh())
        .catch(() => {});
    },
    [kept, refresh],
  );
  return { side: kept ? (account?.intent ?? null) : null, kept, choose };
}
