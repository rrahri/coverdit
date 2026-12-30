import { PASSWORD_MIN } from "@coverdit/shared";
import { PressScale, colors, radius } from "@coverdit/ui";
import { router, useLocalSearchParams } from "expo-router";
import { type ComponentRef, useRef, useState } from "react";
import { ActivityIndicator, StyleSheet, TextInput } from "react-native";
import { Screen } from "../components/Screen";
import { Txt } from "../components/Txt";
import { ApiError } from "../lib/api";
import { useSession } from "../lib/session";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function message(err: unknown): string {
  switch (err instanceof ApiError ? err.code : "") {
    case "invalid_invite":
      return "That email and code do not match, or the code has run out. Check them, or ask Coverdit for a new code.";
    case "sign_in_as_usual":
      return "This email already signs in with Apple or Google. Go back and sign in that way, as usual. Your business is now there.";
    case "account_hidden":
      return "This account is paused. Write to hello@coverdit.org if you think that is a mistake.";
    case "unreachable":
      return "We couldn't reach Coverdit. Check your connection.";
    default:
      return "That did not work. Please try again.";
  }
}

// Where someone invited to run a business's wall uses their one-time code and
// chooses a password. The link in their email opens this with both filled in.
export default function Invite() {
  const params = useLocalSearchParams<{ email?: string; code?: string }>();
  const { acceptInvite } = useSession();
  const [email, setEmail] = useState(params.email ?? "");
  const [code, setCode] = useState(params.code ?? "");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const codeField = useRef<ComponentRef<typeof TextInput>>(null);
  const passwordField = useRef<ComponentRef<typeof TextInput>>(null);

  const submit = async () => {
    if (busy) return;
    const address = email.trim();
    if (!EMAIL.test(address)) return setError("Enter your email address.");
    if (code.replace(/[^a-z0-9]/gi, "").length < 8) {
      return setError("Enter the eight letters and numbers of your code.");
    }
    if (password.length < PASSWORD_MIN) {
      return setError(
        `Choose a password of at least ${PASSWORD_MIN} characters.`,
      );
    }
    setBusy(true);
    setError(null);
    try {
      await acceptInvite({ email: address, code: code.trim(), password });
      if (router.canDismiss()) router.dismissAll();
      router.replace("/manage");
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen form>
      <PressScale
        onPress={() =>
          router.canGoBack() ? router.back() : router.replace("/welcome")
        }
        accessibilityRole="button"
        style={styles.back}
      >
        <Txt kind="strong" style={styles.link}>
          Back
        </Txt>
      </PressScale>
      <Txt kind="h1">Set up your sign-in</Txt>
      <Txt kind="soft">
        For the person who runs a business's wall. Enter the code Coverdit sent
        or gave you, and choose a password.
      </Txt>
      <TextInput
        value={email}
        onChangeText={setEmail}
        placeholder="Email"
        placeholderTextColor={colors.text}
        accessibilityLabel="Email"
        keyboardType="email-address"
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="email"
        textContentType="username"
        maxLength={254}
        returnKeyType="next"
        onSubmitEditing={() => codeField.current?.focus()}
        style={styles.input}
      />
      <TextInput
        ref={codeField}
        value={code}
        onChangeText={(text) => setCode(text.toUpperCase())}
        placeholder="Sign-in code"
        placeholderTextColor={colors.text}
        accessibilityLabel="Sign-in code, eight letters and numbers"
        autoCapitalize="characters"
        autoCorrect={false}
        textContentType="oneTimeCode"
        maxLength={20}
        returnKeyType="next"
        onSubmitEditing={() => passwordField.current?.focus()}
        style={[styles.input, styles.code]}
      />
      <TextInput
        ref={passwordField}
        value={password}
        onChangeText={setPassword}
        placeholder={`Choose a password, at least ${PASSWORD_MIN} characters`}
        placeholderTextColor={colors.text}
        accessibilityLabel="Choose a password"
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="new-password"
        textContentType="newPassword"
        maxLength={200}
        returnKeyType="go"
        onSubmitEditing={() => void submit()}
        style={styles.input}
      />
      {error ? (
        <Txt style={styles.error} accessibilityLiveRegion="assertive">
          {error}
        </Txt>
      ) : null}
      <PressScale
        disabled={busy}
        onPress={() => void submit()}
        accessibilityRole="button"
        style={styles.submit}
      >
        {busy ? (
          <ActivityIndicator color={colors.navy} />
        ) : (
          <Txt kind="strong">Set up my sign-in</Txt>
        )}
      </PressScale>
    </Screen>
  );
}

const styles = StyleSheet.create({
  back: { alignSelf: "flex-start", minHeight: 44, justifyContent: "center" },
  link: { color: colors.link },
  input: {
    minHeight: 54,
    borderWidth: 1.5,
    borderColor: colors.field,
    borderRadius: radius,
    paddingHorizontal: 16,
    fontFamily: "Regular",
    fontSize: 17,
    color: colors.navy,
  },
  code: { fontFamily: "Bold", letterSpacing: 2 },
  error: { color: colors.error, fontFamily: "Bold" },
  submit: {
    minHeight: 54,
    borderRadius: radius,
    backgroundColor: colors.gold,
    alignItems: "center",
    justifyContent: "center",
  },
});
