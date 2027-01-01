import { EMAIL_FORMAT, INVITE_POINTS, emailSuggestion } from "@coverdit/shared";
import { PressScale, RiseIn, colors, radius } from "@coverdit/ui";
import { Image } from "expo-image";
import { router } from "expo-router";
import { useState } from "react";
import {
  ActivityIndicator,
  Share,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { AddressField } from "../components/AddressField";
import { BackLink } from "../components/BackLink";
import { Brand } from "../components/Brand";
import { Screen } from "../components/Screen";
import { Txt } from "../components/Txt";
import { ApiError, api, mediaUrl } from "../lib/api";
import { useConfig } from "../lib/config";
import { useSession } from "../lib/session";
import { shared } from "../lib/styles";

function problem(err: unknown): string {
  const code = err instanceof ApiError ? err.code : "";
  if (code === "too_many") {
    return "That is all we can take from you today. Please try the rest tomorrow.";
  }
  if (code === "unreachable") {
    return "We couldn't reach Coverdit. Check your connection.";
  }
  return "That did not send. Please try again.";
}

function emailProblem(err: unknown): string {
  switch (err instanceof ApiError ? err.code : "") {
    case "invalid_email":
      return "Check that email address.";
    case "already_sent":
      return "The link has already been emailed for this business.";
    case "cannot_email":
      return "We can't email that address. Show the code or share the link instead.";
    case "too_many":
      return "That is all the emails we can send for you today. Show the code or share the link instead.";
    case "unreachable":
      return "We couldn't reach Coverdit. Check your connection.";
    default:
      return "We could not send that email. Show the code or share the link instead.";
  }
}

// What a person has once they have added a business: the link it signs up with.
type Invite = { id: string; link: string; name: string; canEmail: boolean };

// Someone signed in adds a business that is not on Coverdit, then shows its
// staff a card with a code to scan, or sends them the link. The Coverdit team
// sees who added it; the business is never told.
export default function Suggest() {
  const { account } = useSession();
  const [businessName, setBusinessName] = useState("");
  const [address, setAddress] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [invite, setInvite] = useState<Invite | null>(null);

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
      const made = await api.suggestBusiness({
        businessName: name,
        address: address.trim(),
        note: note.trim(),
      });
      setInvite({ ...made, name });
      setBusinessName("");
      setAddress("");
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
        <Txt kind="h1">Invite a business</Txt>
        <Txt>
          Sign in or create an account first. Then you can add a business and
          show its staff how to join.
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

  if (invite) {
    return <InviteCard invite={invite} onAnother={() => setInvite(null)} />;
  }

  return (
    <Screen form>
      <BackLink />
      <Txt kind="h1">Invite a business</Txt>
      <Txt>
        Need something from a place that is not on Coverdit? Add it here. You
        get a card to show the staff, and a link to send them.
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
      <AddressField
        value={address}
        onChangeText={setAddress}
        onPick={(picked) =>
          setAddress(
            [picked.address, picked.city, picked.state]
              .filter(Boolean)
              .join(", ")
              .slice(0, 200),
          )
        }
      />
      <TextInput
        value={note}
        onChangeText={setNote}
        placeholder="What you would want covered there (optional)"
        placeholderTextColor={colors.text}
        accessibilityLabel="What you would want covered there, optional"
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
          <Txt kind="strong">Next: show the staff</Txt>
        )}
      </PressScale>
      <Txt kind="soft">
        The Coverdit team sees that you added it. We never tell the business who
        did.
      </Txt>
    </Screen>
  );
}

// The card to hold up at the counter, and the ways to send the link.
function InviteCard({
  invite,
  onAnother,
}: { invite: Invite; onAnother: () => void }) {
  const { business } = useConfig().config.settings;
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);

  const send = async () => {
    if (busy) return;
    const typed = email.trim().toLowerCase();
    if (!EMAIL_FORMAT.test(typed)) {
      setError("Enter the email address to send the link to.");
      return;
    }
    const meant = emailSuggestion(typed);
    if (meant) {
      setError(`Did you mean ${meant}?`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.emailInvite(invite.id, typed);
      setSentTo(typed);
    } catch (err) {
      setError(emailProblem(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen form>
      <BackLink />
      <Txt kind="soft">Show this to the staff or the manager.</Txt>
      <RiseIn style={styles.card}>
        <Brand size={36} />
        <Txt kind="h1">{business.inviteHeadline}</Txt>
        {INVITE_POINTS.map((point) => (
          <View key={point} style={styles.point}>
            <Txt kind="strong">•</Txt>
            <Txt style={shared.grow}>{point}</Txt>
          </View>
        ))}
        <Image
          source={{ uri: mediaUrl(`/qr/invite/${invite.id}`) }}
          style={styles.qr}
          contentFit="contain"
          accessibilityLabel="A code to scan with a phone's camera. It opens the sign-up for a business."
        />
        <Txt kind="strong" style={styles.centre}>
          Scan to sign up in about 5 minutes
        </Txt>
      </RiseIn>

      <PressScale
        accessibilityRole="button"
        onPress={() =>
          void Share.share({
            message: `${business.inviteHeadline} Sign up ${invite.name} in about 5 minutes: ${invite.link}`,
          }).catch(() => {})
        }
        style={shared.solid}
      >
        <Txt kind="strong" style={shared.white}>
          Share the link
        </Txt>
      </PressScale>

      {invite.canEmail && business.inviteEmailEnabled ? (
        sentTo ? (
          <Txt kind="strong" accessibilityLiveRegion="polite">
            Sent. The link is on its way to {sentTo}.
          </Txt>
        ) : (
          <View style={styles.email}>
            <Txt kind="strong">Or email it to them</Txt>
            <Txt kind="soft">
              Ask for the address and type it here. We send the link once and
              nothing else.
            </Txt>
            <TextInput
              value={email}
              onChangeText={setEmail}
              placeholder="The business's email"
              placeholderTextColor={colors.text}
              accessibilityLabel="The business's email"
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              maxLength={254}
              style={shared.input}
            />
            {error ? (
              <Txt style={styles.error} accessibilityLiveRegion="assertive">
                {error}
              </Txt>
            ) : null}
            <PressScale
              disabled={busy}
              onPress={() => void send()}
              accessibilityRole="button"
              style={styles.submit}
            >
              {busy ? (
                <ActivityIndicator color={colors.navy} />
              ) : (
                <Txt kind="strong">Email the link</Txt>
              )}
            </PressScale>
          </View>
        )
      ) : null}

      <PressScale
        onPress={onAnother}
        accessibilityRole="button"
        style={shared.outline}
      >
        <Txt kind="strong">Add another business</Txt>
      </PressScale>
    </Screen>
  );
}

const styles = StyleSheet.create({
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
  card: {
    gap: 12,
    padding: 18,
    borderRadius: radius,
    borderWidth: 2,
    borderColor: colors.navy,
    backgroundColor: colors.white,
  },
  point: { flexDirection: "row", gap: 10 },
  qr: {
    alignSelf: "center",
    width: 220,
    height: 220,
    borderRadius: 12,
    backgroundColor: "#fff",
  },
  centre: { textAlign: "center" },
  email: { gap: 10 },
});
