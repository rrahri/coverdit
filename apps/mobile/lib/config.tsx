import {
  type AppConfig,
  AppConfigSchema,
  DEFAULT_APP_SETTINGS,
} from "@coverdit/shared";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  type ReactNode,
  createContext,
  useContext,
  useEffect,
  useState,
} from "react";
import { AppState } from "react-native";
import { api } from "./api";
import { DEMO } from "./demo";

const KEY = "app-config";
const DEFAULTS: AppConfig = {
  settings: DEFAULT_APP_SETTINGS,
  stripePublishableKey: null,
  googleWebClientId: null,
  googleIosClientId: null,
  brandLogoUrl: null,
};

const ConfigContext = createContext<{ config: AppConfig; ready: boolean }>({
  config: DEFAULTS,
  ready: false,
});

// What admins control. The app opens with the copy from last time, so it never waits
// for the network, and picks up changes in the background.
export function ConfigProvider({ children }: { children: ReactNode }) {
  const [config, setConfig] = useState(DEFAULTS);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let fresh = false;
    // Screenshots never show what an earlier run saved.
    (DEMO ? Promise.resolve(null) : AsyncStorage.getItem(KEY))
      .then((text) => {
        const saved = AppConfigSchema.safeParse(text ? JSON.parse(text) : null);
        if (saved.success && !fresh) setConfig(saved.data);
      })
      .catch(() => {})
      .finally(() => setReady(true));

    const refresh = () =>
      api
        .config()
        .then((next) => {
          fresh = true;
          setConfig(next);
          if (DEMO) return;
          return AsyncStorage.setItem(KEY, JSON.stringify(next));
        })
        // Offline is fine: the saved copy or the defaults still work.
        .catch(() => {});
    refresh();
    const listener = AppState.addEventListener("change", (state) => {
      if (state === "active") refresh();
    });
    return () => listener.remove();
  }, []);

  return (
    <ConfigContext.Provider value={{ config, ready }}>
      {children}
    </ConfigContext.Provider>
  );
}

export const useConfig = () => useContext(ConfigContext);
