import { ADMIN_PASSWORD_MIN } from "@coverdit/shared";
import { ButtonProgress, TapPillGlide, colors, radius } from "@coverdit/ui";
import { router } from "expo-router";
import { useState } from "react";
import { StyleSheet } from "react-native";
import { useAdmin } from "../../lib/admin";
import { ApiError } from "../../lib/api";
import { Screen } from "../Screen";
import { Txt } from "../Txt";
import { Field, Problem, TextLink } from "./parts";

const MODES = [
  { value: "signIn", label: "Sign in" },
  { value: "setUp", label: "First time" },
] as const;

function message(err: unknown): string {
  const code = err instanceof ApiError ? err.code : "";
  if (code === "invalid_credentials") {
    return "That email and password did not work. After five wrong tries an account is locked for 15 minutes.";
  }
  if (code === "not_allowed") {
    return "That did not work. Check the setup code, and that your email is on the admin list.";
  }
  if (code === "already_set_up") {
    return "That email already has an admin account. Choose Sign in.";
  }
  if (code === "invalid_request") {
    return `Use a real email and a password of at least ${ADMIN_PASSWORD_MIN} characters.`;
  }
  if (code === "unreachable") {
    return "We couldn't reach Coverdit. Check your connection.";
  }
  return "We couldn't sign you in just now. Try again in a moment.";
}

export function Gate() {
  const { signIn, expired } = useAdmin();
  const [mode, setMode] = useState<"signIn" | "setUp">("signIn");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [setupCode, setSetupCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const setUp = mode === "setUp";

  const submit = async () => {
    if (busy) return;
    if (!email.trim() || !password || (setUp && !setupCode.trim())) {
      setProblem("Fill in every box.");
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      await signIn({
        email: email.trim(),
        password,
        ...(setUp ? { setupCode: setupCode.trim() } : {}),
      });
    } catch (err) {
      setProblem(message(err));
      setBusy(false);
    }
  };

  return (
    <Screen form>
      <TextLink
        label="Back to the app"
        onPress={() => router.dismissTo("/account")}
      />
      <Txt kind="h1">Coverdit admin</Txt>
      <Txt kind="soft">
        {expired
          ? "Your admin session ended. Sign in again to carry on."
          : "Use your admin email and password, the same as on the admin website."}
      </Txt>
      <TapPillGlide
        options={MODES}
        value={mode}
        onChange={(next) => {
          setMode(next);
          setProblem(null);
        }}
        label="Sign in, or set up an admin account"
        role="tab"
        style={styles.modes}
        pillStyle={styles.pill}
        renderOption={(option, selected) => (
          <Txt kind="strong" style={selected ? styles.on : null}>
            {option.label}
          </Txt>
        )}
      />
      <Field
        label="Admin email"
        value={email}
        onChangeText={setEmail}
        keyboardType="email-address"
        autoCapitalize="none"
        autoComplete="email"
        textContentType="username"
        maxLength={254}
      />
      <Field
        label={
          setUp
            ? `New password, at least ${ADMIN_PASSWORD_MIN} characters`
            : "Password"
        }
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoCapitalize="none"
        autoComplete={setUp ? "new-password" : "current-password"}
        textContentType={setUp ? "newPassword" : "password"}
        maxLength={200}
        returnKeyType={setUp ? "next" : "go"}
        onSubmitEditing={() => {
          if (!setUp) void submit();
        }}
      />
      {setUp ? (
        <Field
          label="Setup code"
          value={setupCode}
          onChangeText={setSetupCode}
          secureTextEntry
          autoCapitalize="none"
          autoComplete="off"
          textContentType="none"
          maxLength={200}
          returnKeyType="go"
          onSubmitEditing={() => void submit()}
        />
      ) : null}
      <Problem>{problem}</Problem>
      <ButtonProgress
        state={busy ? "busy" : "idle"}
        onPress={() => void submit()}
        label={setUp ? "Create admin account" : "Sign in"}
        busyLabel="Signing in"
        doneLabel="Signed in"
      >
        <Txt kind="strong" style={styles.on}>
          {setUp ? "Create admin account" : "Sign in"}
        </Txt>
      </ButtonProgress>
    </Screen>
  );
}

const styles = StyleSheet.create({
  modes: { backgroundColor: colors.mist, borderRadius: radius },
  pill: { backgroundColor: colors.navy, borderRadius: radius },
  on: { color: colors.white },
});
