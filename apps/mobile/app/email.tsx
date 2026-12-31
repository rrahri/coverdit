import { EMAIL_FORMAT, PASSWORD_MIN, emailSuggestion } from "@coverdit/shared";
import { PressScale, TapPillGlide, colors, radius } from "@coverdit/ui";
import { router } from "expo-router";
import { type ComponentRef, useRef, useState } from "react";
import { ActivityIndicator, StyleSheet, TextInput, View } from "react-native";
import { Screen } from "../components/Screen";
import { Txt } from "../components/Txt";
import { ApiError } from "../lib/api";
import { useSession } from "../lib/session";

type Mode = "create" | "signIn";
const MODES = [
  { value: "create", label: "Create account" },
  { value: "signIn", label: "Sign in" },
] as const;

function message(err: unknown, mode: Mode): string {
  const code = err instanceof ApiError ? err.code : "";
  if (code === "email_in_use") {
    return "That email already has an account. Sign in, or use the Apple or Google button if that is how you signed up.";
  }
  if (code === "invalid_credentials") {
    return "That email and password do not match. After five wrong tries, wait 15 minutes.";
  }
  if (code === "account_hidden") {
    return "This account is paused. Write to hello@coverdit.org if you think that is a mistake.";
  }
  if (code === "unreachable") {
    return "We couldn't reach Coverdit. Check your connection.";
  }
  return mode === "create"
    ? "Creating your account did not work. Please try again."
    : "Signing in did not work. Please try again.";
}

// Sign up or sign in with an email and a password, for people who would sooner not
// use Apple or Google.
export default function Email() {
  const { signIn } = useSession();
  const [mode, setMode] = useState<Mode>("create");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const emailField = useRef<ComponentRef<typeof TextInput>>(null);
  const passwordField = useRef<ComponentRef<typeof TextInput>>(null);

  const submit = async () => {
    if (busy) return;
    const address = email.trim();
    if (!EMAIL_FORMAT.test(address.toLowerCase())) {
      setError("Enter your email address, like you@example.org.");
      return;
    }
    // Only for a new account: one that exists must still be able to sign in.
    const meant = mode === "create" ? emailSuggestion(address) : null;
    if (meant) {
      setError(`That email looks mistyped. Did you mean ${meant}?`);
      return;
    }
    if (password.length < PASSWORD_MIN) {
      setError(`Use a password of at least ${PASSWORD_MIN} characters.`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await signIn({
        provider: "password",
        email: address,
        password,
        create: mode === "create",
        ...(mode === "create" && name.trim() ? { name: name.trim() } : {}),
      });
      // Back past the welcome screen to wherever the person came from.
      if (router.canDismiss()) router.dismissAll();
      router.replace("/");
    } catch (err) {
      setError(message(err, mode));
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
      <Txt kind="h1">Use your email</Txt>
      <TapPillGlide
        options={MODES}
        value={mode}
        onChange={(next) => {
          setMode(next);
          setError(null);
        }}
        label="Create an account or sign in"
        role="tab"
        style={styles.modes}
        pillStyle={styles.pill}
        renderOption={(option, selected) => (
          <Txt kind="strong" style={selected ? styles.on : null}>
            {option.label}
          </Txt>
        )}
      />
      {mode === "create" ? (
        <TextInput
          value={name}
          onChangeText={setName}
          placeholder="Your name (optional)"
          placeholderTextColor={colors.text}
          accessibilityLabel="Your name, optional"
          autoComplete="name"
          textContentType="name"
          maxLength={120}
          returnKeyType="next"
          onSubmitEditing={() => emailField.current?.focus()}
          style={styles.input}
        />
      ) : null}
      <TextInput
        ref={emailField}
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
        onSubmitEditing={() => passwordField.current?.focus()}
        style={styles.input}
      />
      <TextInput
        ref={passwordField}
        value={password}
        onChangeText={setPassword}
        placeholder={
          mode === "create"
            ? `Password, at least ${PASSWORD_MIN} characters`
            : "Password"
        }
        placeholderTextColor={colors.text}
        accessibilityLabel="Password"
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete={mode === "create" ? "new-password" : "current-password"}
        textContentType={mode === "create" ? "newPassword" : "password"}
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
          <Txt kind="strong">
            {mode === "create" ? "Create account" : "Sign in"}
          </Txt>
        )}
      </PressScale>
      {mode === "create" ? (
        <View>
          <Txt kind="soft">
            Keep your password somewhere safe. There is no way to reset it yet.
          </Txt>
        </View>
      ) : null}
      <PressScale
        onPress={() => router.push("/invite")}
        accessibilityRole="link"
        style={styles.back}
      >
        <Txt kind="strong" style={styles.link}>
          I have a sign-in code for my business
        </Txt>
      </PressScale>
    </Screen>
  );
}

const styles = StyleSheet.create({
  back: { alignSelf: "flex-start", minHeight: 44, justifyContent: "center" },
  link: { color: colors.link },
  modes: { backgroundColor: colors.mist, borderRadius: radius },
  pill: { backgroundColor: colors.navy, borderRadius: radius },
  on: { color: colors.white },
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
  error: { color: colors.error, fontFamily: "Bold" },
  submit: {
    minHeight: 54,
    borderRadius: radius,
    backgroundColor: colors.gold,
    alignItems: "center",
    justifyContent: "center",
  },
});
