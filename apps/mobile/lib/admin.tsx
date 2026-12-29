import {
  AdminAppSessionSchema,
  type AdminSignup,
  AdminSignupsResponseSchema,
} from "@coverdit/shared";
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
import { forgetDrafts } from "./adminForm";
import { ApiError, request } from "./api";

const KEY = "admin-session";

interface Saved {
  token: string;
  email: string;
}

export interface AdminLogin {
  email: string;
  password: string;
  // Only the first time, to choose the password.
  setupCode?: string;
}

type Call = <T>(
  schema: Parameters<typeof request<T>>[0],
  path: string,
  options?: { method?: string; body?: unknown },
) => Promise<T>;

interface Admin {
  ready: boolean;
  email: string | null;
  // True when the API ended the session, rather than the person signing out.
  expired: boolean;
  signIn: (login: AdminLogin) => Promise<void>;
  signOut: () => Promise<void>;
  call: Call;
  // Headers for pictures only an admin may see.
  headers: Record<string, string>;
  signups: AdminSignup[] | null;
  signupsFailed: boolean;
  loadSignups: () => Promise<void>;
}

const AdminContext = createContext<Admin | null>(null);

// An admin's session. It is separate from the account the same person may use to give:
// it has its own password, its own token and ends after 12 hours. The API checks every
// request; nothing here decides who is an admin.
export function AdminProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [session, setSession] = useState<Saved | null>(null);
  const [expired, setExpired] = useState(false);
  const [signups, setSignups] = useState<AdminSignup[] | null>(null);
  const [signupsFailed, setSignupsFailed] = useState(false);
  const latestLoad = useRef(0);
  const token = session?.token ?? null;
  const headers = useMemo((): Record<string, string> => {
    return token ? { authorization: `Bearer ${token}` } : {};
  }, [token]);

  useEffect(() => {
    SecureStore.getItemAsync(KEY)
      .then((text) => {
        if (text) setSession(JSON.parse(text) as Saved);
      })
      .catch(() => {})
      .finally(() => setReady(true));
  }, []);

  const forget = useCallback(async () => {
    latestLoad.current++;
    setSession(null);
    setSignups(null);
    await SecureStore.deleteItemAsync(KEY).catch(() => {});
  }, []);

  const call = useCallback<Call>(
    async (schema, path, options) => {
      try {
        return await request(schema, `/admin/api${path}`, {
          ...options,
          token,
        });
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          setExpired(true);
          await forget();
        }
        throw err;
      }
    },
    [token, forget],
  );

  // A slow answer never replaces a newer one.
  const loadSignups = useCallback(async () => {
    const mine = ++latestLoad.current;
    try {
      const body = await call(AdminSignupsResponseSchema, "/signups");
      if (mine !== latestLoad.current) return;
      setSignups(body.signups);
      setSignupsFailed(false);
    } catch {
      if (mine === latestLoad.current) setSignupsFailed(true);
    }
  }, [call]);

  const value = useMemo<Admin>(
    () => ({
      ready,
      email: session?.email ?? null,
      expired,
      signIn: async (login) => {
        const next = await request(
          AdminAppSessionSchema,
          login.setupCode ? "/admin/api/setup" : "/admin/api/login",
          {
            body: login,
            token: null,
            // Asks for the session as a token instead of a cookie.
            headers: { "x-coverdit-client": "app" },
          },
        );
        await SecureStore.setItemAsync(KEY, JSON.stringify(next), {
          keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
        });
        setExpired(false);
        setSession(next);
      },
      signOut: async () => {
        // Best effort: the phone forgets the session even with no connection.
        await request(null, "/admin/api/logout", {
          method: "POST",
          token,
        }).catch(() => {});
        forgetDrafts();
        setExpired(false);
        await forget();
      },
      call,
      headers,
      signups,
      signupsFailed,
      loadSignups,
    }),
    [
      ready,
      session,
      expired,
      token,
      headers,
      call,
      forget,
      signups,
      signupsFailed,
      loadSignups,
    ],
  );
  return (
    <AdminContext.Provider value={value}>{children}</AdminContext.Provider>
  );
}

export function useAdmin(): Admin {
  const admin = useContext(AdminContext);
  if (!admin) throw new Error("useAdmin outside AdminProvider");
  return admin;
}
