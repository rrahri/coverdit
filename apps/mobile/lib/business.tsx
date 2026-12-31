import type { ManagedWall, PendingBusiness } from "@coverdit/shared";
import {
  type ReactNode,
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
} from "react";
import { api } from "./api";

// What the business side of the app shares between its tabs: the businesses this
// person works at, the one being looked at, and a way to load them again.
interface Business {
  // Null until the first answer arrives.
  walls: ManagedWall[] | null;
  pending: PendingBusiness[];
  failed: boolean;
  // The business on screen. Null when there is none, or none yet.
  wall: ManagedWall | null;
  choose: (wallId: string) => void;
  reload: () => Promise<void>;
}

const BusinessContext = createContext<Business | null>(null);

export function BusinessProvider({ children }: { children: ReactNode }) {
  const [walls, setWalls] = useState<ManagedWall[] | null>(null);
  const [pending, setPending] = useState<PendingBusiness[]>([]);
  const [failed, setFailed] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);

  const reload = useCallback(
    () =>
      api
        .myWalls()
        .then((body) => {
          setWalls(body.walls);
          setPending(body.pending);
          setFailed(false);
        })
        .catch(() => setFailed(true)),
    [],
  );
  const value = useMemo<Business>(
    () => ({
      walls,
      pending,
      failed,
      wall: walls?.find((w) => w.id === chosen) ?? walls?.[0] ?? null,
      choose: setChosen,
      reload,
    }),
    [walls, pending, failed, chosen, reload],
  );
  return (
    <BusinessContext.Provider value={value}>
      {children}
    </BusinessContext.Provider>
  );
}

export function useBusiness(): Business {
  const business = useContext(BusinessContext);
  if (!business) throw new Error("useBusiness outside BusinessProvider");
  return business;
}
