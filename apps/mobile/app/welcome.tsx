import type { SignInRequest } from "@coverdit/shared";
import { PressScale, RiseIn, colors, radius } from "@coverdit/ui";
import { GoogleSigninButton } from "@react-native-google-signin/google-signin";
import * as AppleAuthentication from "expo-apple-authentication";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Brand } from "../components/Brand";
import { Txt } from "../components/Txt";
import { WelcomeVideo } from "../components/WelcomeVideo";
import { ApiError } from "../lib/api";
import { useConfig } from "../lib/config";
import { useSession } from "../lib/session";
import { askApple, askGoogle, googleReady } from "../lib/signIn";

const leave = () => (router.canGoBack() ? router.back() : router.replace("/"));
// After signing in, everyone starts on the home tab, a business included.
const home = () => {
  if (router.canDismiss()) router.dismissAll();
  router.replace("/");
};

export default function Welcome() {
  const insets = useSafeAreaInsets();
  const { config } = useConfig();
  const { signIn, finishWelcome } = useSession();
  const { videoEnabled, videoUrl } = config.settings.welcome;
  const [apple, setApple] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const google = googleReady(config);

  useEffect(() => {
    AppleAuthentication.isAvailableAsync()
      .then(setApple)
      .catch(() => {});
  }, []);

  const run = async (ask: () => Promise<SignInRequest | null>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const request = await ask();
      if (!request) return;
      await signIn(request);
      home();
    } catch (err) {
      setError(
        err instanceof ApiError && err.code === "email_in_use"
          ? "That email already has an account. Sign in the way you did before."
          : err instanceof ApiError && err.code === "account_hidden"
            ? "This account is paused. Write to hello@coverdit.org if you think that is a mistake."
            : err instanceof ApiError && err.code === "unreachable"
              ? "We couldn't reach Coverdit. Check your connection."
              : "Signing in did not work. Please try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.page}>
      <WelcomeVideo enabled={videoEnabled} url={videoUrl}>
        <ScrollView
          contentContainerStyle={[
            styles.content,
            { paddingTop: insets.top + 16, paddingBottom: insets.bottom + 16 },
          ]}
        >
          <RiseIn style={styles.words}>
            <Brand size={46} />
            <Txt kind="h2">Already paid for by a neighbor.</Txt>
          </RiseIn>
          <RiseIn order={2} style={styles.panel}>
            {error ? (
              <Txt style={styles.error} accessibilityLiveRegion="assertive">
                {error}
              </Txt>
            ) : null}
            {apple ? (
              <AppleAuthentication.AppleAuthenticationButton
                buttonType={
                  AppleAuthentication.AppleAuthenticationButtonType.CONTINUE
                }
                buttonStyle={
                  AppleAuthentication.AppleAuthenticationButtonStyle.BLACK
                }
                cornerRadius={radius}
                style={styles.apple}
                onPress={() => void run(askApple)}
              />
            ) : null}
            {google ? (
              <GoogleSigninButton
                size={GoogleSigninButton.Size.Wide}
                color={GoogleSigninButton.Color.Light}
                style={styles.google}
                disabled={busy}
                onPress={() => void run(() => askGoogle(config))}
              />
            ) : null}
            <PressScale
              disabled={busy}
              onPress={() => router.push("/email")}
              accessibilityRole="button"
              style={styles.email}
            >
              <Txt kind="strong" style={styles.emailText}>
                Use email and a password
              </Txt>
            </PressScale>
            <PressScale
              disabled={busy}
              onPress={() => {
                finishWelcome();
                leave();
              }}
              style={styles.guest}
            >
              {busy ? (
                <ActivityIndicator color={colors.navy} />
              ) : (
                <Txt kind="strong">Continue without an account</Txt>
              )}
            </PressScale>
            <Txt kind="soft" style={styles.center}>
              You never need an account to get help, and no one will ask why.
            </Txt>
            <PressScale
              disabled={busy}
              onPress={() => router.push("/business")}
              accessibilityRole="link"
              style={styles.business}
            >
              <Txt kind="strong" style={styles.businessText}>
                Own a business? Sign it up
              </Txt>
            </PressScale>
            <PressScale
              disabled={busy}
              onPress={() => router.push("/manage")}
              accessibilityRole="link"
              style={styles.business}
            >
              <Txt kind="strong" style={styles.businessText}>
                Work at a business? Sign in
              </Txt>
            </PressScale>
          </RiseIn>
        </ScrollView>
      </WelcomeVideo>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.sky },
  content: {
    flexGrow: 1,
    justifyContent: "space-between",
    paddingHorizontal: 16,
    gap: 24,
    width: "100%",
    maxWidth: 520,
    alignSelf: "center",
  },
  words: { paddingHorizontal: 8, paddingRight: 64 },
  panel: {
    backgroundColor: colors.white,
    borderRadius: 18,
    padding: 18,
    gap: 12,
  },
  apple: { width: "100%", height: 54 },
  google: { width: "100%", height: 56 },
  email: {
    minHeight: 54,
    borderRadius: radius,
    backgroundColor: colors.navy,
    alignItems: "center",
    justifyContent: "center",
  },
  emailText: { color: colors.white },
  business: { minHeight: 44, alignItems: "center", justifyContent: "center" },
  businessText: { color: colors.link },
  guest: {
    minHeight: 54,
    borderRadius: radius,
    borderWidth: 1.5,
    borderColor: colors.navy,
    alignItems: "center",
    justifyContent: "center",
  },
  center: { textAlign: "center" },
  error: { color: colors.error, fontFamily: "Bold" },
});
