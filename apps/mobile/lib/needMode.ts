import { useSyncExternalStore } from "react";

// Whether the person is looking for something for themselves right now. Someone
// who gives sees only "Cover" on a wall, until they say "I need something";
// choosing to give again puts it back. Kept only while the app is open.
let need = false;
const listeners = new Set<() => void>();

export function setNeedMode(next: boolean) {
  if (need === next) return;
  need = next;
  for (const listener of listeners) listener();
}

export function useNeedMode(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => need,
  );
}
