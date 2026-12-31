import type {
  Account,
  RedeemInviteRequest,
  SignInInput,
} from "@coverdit/shared";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import {
  type ReactNode,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ApiError, api, setGuestToken, setSessionToken } from "./api";
import { DEMO, demoAccount } from "./demo";
import { forgetPush, syncPush } from "./notifications";

const TOKEN = "session-token";
const ACCOUNT = "session-account";
const WELCOMED = "welcomed";
const GUEST = "guest-token";

interface Session {
  ready: boolean;
  account: Account | null;
  // True once someone has got past the welcome screen, signed in or not.
  welcomed: boolean;
  finishWelcome: () => void;
  // True once this phone has claimed without an account, so it may be holding
  // something. `beGuest` makes the phone a guest before its first such claim.
  guest: boolean;
  beGuest: () => Promise<void>;
  signIn: (request: SignInInput) => Promise<void>;
  // Sets up a sign-in from the one-time code a business was sent, and signs in.
  acceptInvite: (request: RedeemInviteRequest) => Promise<void>;
  // Asks the API again who this person is, after something that can change it,
  // such as signing a business up.
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
  deleteAccount: () => Promise<void>;
}

const SessionContext = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [account, setAccount] = useState<Account | null>(null);
  const [welcomed, setWelcomed] = useState(false);
  const [guest, setGuest] = useState(false);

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
      const [token, saved, seen, guestValue] = await Promise.all([
        SecureStore.getItemAsync(TOKEN),
        SecureStore.getItemAsync(ACCOUNT),
        AsyncStorage.getItem(WELCOMED),
        SecureStore.getItemAsync(GUEST),
      ]);
      setWelcomed(seen === "1");
      setGuestToken(guestValue);
      setGuest(Boolean(guestValue));
      if (!token || !saved) return;
      setSessionToken(token);
      setAccount(JSON.parse(saved) as Account);
      void syncPush();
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

  const begin = useCallback(
    async ({ token, account: next }: { token: string; account: Account }) => {
      await SecureStore.setItemAsync(TOKEN, token);
      await SecureStore.setItemAsync(ACCOUNT, JSON.stringify(next));
      setSessionToken(token);
      setAccount(next);
      finishWelcome();
      // A phone that already said yes to notifications now gets this person's.
      void syncPush();
    },
    [finishWelcome],
  );

  // Stays the same function from one render to the next, and leaves the account
  // alone when nothing changed, so a screen may call it each time it is shown.
  const signedIn = useRef(false);
  signedIn.current = account !== null;
  const refresh = useCallback(async () => {
    if (!signedIn.current) return;
    const next = await api.me().catch(() => null);
    if (!next || !signedIn.current) return;
    const text = JSON.stringify(next);
    setAccount((now) => (now && JSON.stringify(now) === text ? now : next));
    await SecureStore.setItemAsync(ACCOUNT, text).catch(() => {});
  }, []);

  const value = useMemo<Session>(
    () => ({
      ready,
      account,
      welcomed,
      finishWelcome,
      guest,
      beGuest: async () => {
        if (guest) return;
        const value = `${Crypto.randomUUID()}${Crypto.randomUUID()}`;
        await SecureStore.setItemAsync(GUEST, value);
        setGuestToken(value);
        setGuest(true);
      },
      signIn: async (request) => begin(await api.signIn(request)),
      acceptInvite: async (request) => begin(await api.redeemInvite(request)),
      refresh,
      signOut: async () => {
        // Best effort: the phone forgets the session even with no connection.
        await forgetPush();
        await api.signOut().catch(() => {});
        await forget();
      },
      deleteAccount: async () => {
        await api.deleteAccount();
        await forget();
      },
    }),
    [ready, account, welcomed, guest, begin, finishWelcome, forget, refresh],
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
