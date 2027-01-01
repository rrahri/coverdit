import { PressScale, RiseIn, colors, radius } from "@coverdit/ui";
import { router } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, StyleSheet, TextInput, View } from "react-native";
import { Art } from "../components/Art";
import { BackLink } from "../components/BackLink";
import { Screen } from "../components/Screen";
import { Txt } from "../components/Txt";
import { ApiError, api } from "../lib/api";
import { useSession } from "../lib/session";
import { shared } from "../lib/styles";

function problem(err: unknown): string {
  const code = err instanceof ApiError ? err.code : "";
  if (code === "too_many") {
    return "That is all we can take from you today. Please send the rest tomorrow.";
  }
  if (code === "unreachable") {
    return "We couldn't reach Coverdit. Check your connection.";
  }
  return "That did not send. Please try again.";
}

// A signed-in person tells us about a business that should be on Coverdit.
// Only the name is needed. It goes to the Coverdit team, who get in touch with
// the business; nothing typed here is shown in the app.
export default function Suggest() {
  const { account } = useSession();
  const [businessName, setBusinessName] = useState("");
  const [website, setWebsite] = useState("");
  const [contact, setContact] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);

  const submit = async () => {
    if (busy) return;
    const name = businessName.trim();
    if (!name) {
      setError("Enter the name of the business.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.suggestBusiness({
        businessName: name,
        website: website.trim(),
        contact: contact.trim(),
        note: note.trim(),
      });
      setSent(name);
      setBusinessName("");
      setWebsite("");
      setContact("");
      setNote("");
    } catch (err) {
      setError(problem(err));
    } finally {
      setBusy(false);
    }
  };

  if (!account) {
    return (
      <Screen>
        <BackLink />
        <Txt kind="h1">Recommend a business</Txt>
        <Txt>
          Sign in first, so we know who to thank when the business joins.
        </Txt>
        <PressScale
          onPress={() => router.push("/welcome")}
          accessibilityRole="button"
          style={styles.submit}
        >
          <Txt kind="strong">Sign in or create an account</Txt>
        </PressScale>
      </Screen>
    );
  }

  if (sent) {
    return (
      <Screen>
        <BackLink />
        <RiseIn style={styles.done}>
          <Art name="heart" size={56} />
          <Txt kind="h1">Thank you</Txt>
          <Txt>
            We have {sent} on our list, with your name beside it. The Coverdit
            team will get in touch with them.
          </Txt>
        </RiseIn>
        <PressScale
          onPress={() => setSent(null)}
          accessibilityRole="button"
          style={styles.submit}
        >
          <Txt kind="strong">Suggest another</Txt>
        </PressScale>
      </Screen>
    );
  }

  return (
    <Screen form>
      <BackLink />
      <Txt kind="h1">Recommend a business</Txt>
      <Txt>
        Know a cafe, barber, shop or group that should be on Coverdit? Tell us
        what you know and we will invite them. Only the name is needed.
      </Txt>
      <TextInput
        value={businessName}
        onChangeText={setBusinessName}
        placeholder="Name of the business"
        placeholderTextColor={colors.text}
        accessibilityLabel="Name of the business"
        maxLength={120}
        returnKeyType="next"
        style={shared.input}
      />
      <TextInput
        value={website}
        onChangeText={setWebsite}
        placeholder="Its website (optional)"
        placeholderTextColor={colors.text}
        accessibilityLabel="Its website, optional"
        keyboardType="url"
        autoCapitalize="none"
        autoCorrect={false}
        maxLength={200}
        returnKeyType="next"
        style={shared.input}
      />
      <TextInput
        value={contact}
        onChangeText={setContact}
        placeholder="An email, phone number or who to ask for (optional)"
        placeholderTextColor={colors.text}
        accessibilityLabel="An email, phone number or who to ask for, optional"
        autoCapitalize="none"
        autoCorrect={false}
        maxLength={200}
        returnKeyType="next"
        style={shared.input}
      />
      <TextInput
        value={note}
        onChangeText={setNote}
        placeholder="Anything else, such as where it is or why it fits (optional)"
        placeholderTextColor={colors.text}
        accessibilityLabel="Anything else, optional"
        maxLength={300}
        multiline
        style={[shared.input, styles.tall]}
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
          <Txt kind="strong">Send to Coverdit</Txt>
        )}
      </PressScale>
      <View>
        <Txt kind="soft">
          Only the Coverdit team sees this. We never tell the business who
          suggested it.
        </Txt>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  done: { gap: 12, alignItems: "flex-start" },
  tall: { minHeight: 96, paddingTop: 14, textAlignVertical: "top" },
  error: { color: colors.error, fontFamily: "Bold" },
  submit: {
    minHeight: 54,
    borderRadius: radius,
    backgroundColor: colors.gold,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 16,
  },
});
