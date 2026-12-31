import { MotionProvider, colors } from "@coverdit/ui";
import { LibreFranklin_400Regular } from "@expo-google-fonts/libre-franklin/400Regular";
import { LibreFranklin_700Bold } from "@expo-google-fonts/libre-franklin/700Bold";
import { LibreFranklin_800ExtraBold } from "@expo-google-fonts/libre-franklin/800ExtraBold";
import * as Sentry from "@sentry/react-native";
import { handleURLCallback } from "@stripe/stripe-react-native";
import { useFonts } from "expo-font";
import * as Notifications from "expo-notifications";
import { type Href, Stack, router } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useState } from "react";
import { Linking } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { KeyboardProvider } from "react-native-keyboard-controller";
import { LoadingScreen, SPLASH_COLOR } from "../components/LoadingScreen";
import { ConfigProvider, useConfig } from "../lib/config";
import { pathFrom } from "../lib/notifications";
import { SessionProvider, useSession } from "../lib/session";
import { useOtaUpdates } from "../lib/updates";

Sentry.init({
  dsn: process.env.EXPO_PUBLIC_SENTRY_DSN,
  tracesSampleRate: 0.1,
});

// The loading screen takes over from the system splash screen when it is ready.
SplashScreen.preventAutoHideAsync().catch(() => {});

function App() {
  const { config, ready: configReady } = useConfig();
  const { ready: sessionReady } = useSession();
  const [fontsLoaded, fontError] = useFonts({
    Regular: LibreFranklin_400Regular,
    Bold: LibreFranklin_700Bold,
    ExtraBold: LibreFranklin_800ExtraBold,
  });
  const [covered, setCovered] = useState(true);
  const uncover = useCallback(() => setCovered(false), []);
  useOtaUpdates();

  // A bank's confirmation page comes back to the app through a link Stripe handles.
  useEffect(() => {
    const listener = Linking.addEventListener("url", ({ url }) => {
      handleURLCallback(url).catch(() => {});
    });
    return () => listener.remove();
  }, []);

  const ready = configReady && sessionReady && (fontsLoaded || !!fontError);

  // Tapping a notification opens the screen it is about, also when the tap is
  // what started the app.
  const tap = Notifications.useLastNotificationResponse();
  const tapped = pathFrom(tap);
  const tapId = tap?.notification.request.identifier;
  // biome-ignore lint/correctness/useExhaustiveDependencies: once for each tap
  useEffect(() => {
    if (ready && tapped) router.push(tapped as Href);
  }, [ready, tapId]);
  const { loading, motion } = config.settings;
  return (
    <MotionProvider settings={motion}>
      <StatusBar style="dark" />
      {ready ? (
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: colors.white },
          }}
        >
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="(business)" />
          <Stack.Screen name="welcome" options={{ animation: "fade" }} />
        </Stack>
      ) : null}
      {covered ? (
        <LoadingScreen
          ready={ready}
          play={loading.videoEnabled}
          logoMs={loading.logoMs}
          maxMs={loading.maxMs}
          onGone={uncover}
        />
      ) : null}
    </MotionProvider>
  );
}

function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: SPLASH_COLOR }}>
      <KeyboardProvider>
        <ConfigProvider>
          <SessionProvider>
            <App />
          </SessionProvider>
        </ConfigProvider>
      </KeyboardProvider>
    </GestureHandlerRootView>
  );
}

export default Sentry.wrap(RootLayout);
