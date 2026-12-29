import type { Account, SignInInput } from "@coverdit/shared";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";
import {
  type ReactNode,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { ApiError, api, setSessionToken } from "./api";
import { DEMO, demoAccount } from "./demo";

const TOKEN = "session-token";
const ACCOUNT = "session-account";
const WELCOMED = "welcomed";

interface Session {
  ready: boolean;
  account: Account | null;
  // True once someone has got past the welcome screen, signed in or not.
  welcomed: boolean;
  finishWelcome: () => void;
  signIn: (request: SignInInput) => Promise<void>;
  signOut: () => Promise<void>;
  deleteAccount: () => Promise<void>;
}

const SessionContext = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [account, setAccount] = useState<Account | null>(null);
  const [welcomed, setWelcomed] = useState(false);

  const forget = useCallback(async () => {
    setSessionToken(null);
    setAccount(null);
    await Promise.all([
      SecureStore.deleteItemAsync(TOKEN),
      SecureStore.deleteItemAsync(ACCOUNT),
    ]).catch(() => {});
  }, []);

  useEffect(() => {
    // Screenshots start signed in as the sample person, past the welcome screen.
    if (DEMO) {
      setAccount(demoAccount);
      setWelcomed(true);
      setReady(true);
      return;
    }
    (async () => {
      const [token, saved, seen] = await Promise.all([
        SecureStore.getItemAsync(TOKEN),
        SecureStore.getItemAsync(ACCOUNT),
        AsyncStorage.getItem(WELCOMED),
      ]);
      setWelcomed(seen === "1");
      if (!token || !saved) return;
      setSessionToken(token);
      setAccount(JSON.parse(saved) as Account);
      // Checked in the background. Only a clear "no" signs the person out; being
      // offline does not.
      api
        .me()
        .then(setAccount)
        .catch((err: unknown) => {
          if (err instanceof ApiError && err.status === 401) void forget();
        });
    })()
      .catch(() => {})
      .finally(() => setReady(true));
  }, [forget]);

  const finishWelcome = useCallback(() => {
    setWelcomed(true);
    AsyncStorage.setItem(WELCOMED, "1").catch(() => {});
  }, []);

  const value = useMemo<Session>(
    () => ({
      ready,
      account,
      welcomed,
      finishWelcome,
      signIn: async (request) => {
        const { token, account: next } = await api.signIn(request);
        await SecureStore.setItemAsync(TOKEN, token);
        await SecureStore.setItemAsync(ACCOUNT, JSON.stringify(next));
        setSessionToken(token);
        setAccount(next);
        finishWelcome();
      },
      signOut: async () => {
        // Best effort: the phone forgets the session even with no connection.
        await api.signOut().catch(() => {});
        await forget();
      },
      deleteAccount: async () => {
        await api.deleteAccount();
        await forget();
      },
    }),
    [ready, account, welcomed, finishWelcome, forget],
  );
  return (
    <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
  );
}

export function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) throw new Error("useSession outside SessionProvider");
  return session;
}
