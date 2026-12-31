import {
  type BusinessRole,
  type StaffResponse,
  emailSuggestion,
} from "@coverdit/shared";
import { PressScale, SkeletonHandoff, colors } from "@coverdit/ui";
import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { TextInput, View } from "react-native";
import { ApiError, api } from "../lib/api";
import { shared } from "../lib/styles";
import { Txt } from "./Txt";

const ROLE: Record<BusinessRole, string> = {
  admin: "Admin",
  employee: "Employee",
};

function problemText(err: unknown): string {
  switch (err instanceof ApiError ? err.code : "") {
    case "last_admin":
      return "A business needs at least one admin. Make someone else an admin first.";
    case "invalid_request":
      return "Check the email address.";
    case "unreachable":
      return "We couldn't reach Coverdit. Check your connection and try again.";
    default:
      return "That did not save. Try again.";
  }
}

// Who works at the business, for its admins: add someone, change what they may
// do, or take them off.
export function TeamCard({ wallId }: { wallId: string }) {
  const [team, setTeam] = useState<StaffResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<BusinessRole>("employee");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);

  useFocusEffect(
    useCallback(() => {
      let current = true;
      api
        .team(wallId)
        .then((body) => {
          if (!current) return;
          setTeam(body);
          setFailed(false);
        })
        .catch(() => current && setFailed(true));
      return () => {
        current = false;
      };
    }, [wallId]),
  );

  const run = async (
    action: () => Promise<StaffResponse>,
    done?: (body: StaffResponse) => string,
  ) => {
    setNote(null);
    setBusy(true);
    try {
      const body = await action();
      setTeam(body);
      if (done) setNote({ text: done(body), bad: false });
      return true;
    } catch (err) {
      setNote({ text: problemText(err), bad: true });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const add = async () => {
    const address = email.trim();
    if (!address) return;
    const meant = emailSuggestion(address);
    if (meant) {
      return setNote({
        text: `That email looks mistyped. Did you mean ${meant}?`,
        bad: true,
      });
    }
    let outcome = "added";
    const saved = await run(
      async () => {
        const body = await api.addToTeam(wallId, { email: address, role });
        outcome = body.outcome;
        return body;
      },
      () =>
        outcome === "added"
          ? `${address} can sign in and work here now.`
          : outcome === "invited"
            ? `We emailed ${address} a code to set up their sign-in.`
            : `${address} is invited, but the email could not be sent. Ask Coverdit for a code to pass on.`,
    );
    if (saved) setEmail("");
  };

  return (
    <View style={shared.card} accessibilityLabel="Your team">
      <Txt kind="h2">Your team</Txt>
      <Txt kind="soft">
        An employee hands over tickets and sees the pickup times. An admin can
        also change the menu, the times, the team and the payout account.
      </Txt>
      {failed && !team ? (
        <Txt>We couldn't load your team. Check your connection.</Txt>
      ) : (
        <SkeletonHandoff loading={team === null} rows={2} rowHeight={56}>
          {team?.members.map((member) => (
            <View key={member.userId} style={{ gap: 8 }}>
              <View style={shared.row}>
                <View style={shared.grow}>
                  <Txt kind="strong">
                    {member.name ?? member.email}
                    {member.you ? " (you)" : ""}
                  </Txt>
                  <Txt kind="soft">
                    {ROLE[member.role]}
                    {member.name ? `, ${member.email}` : ""}
                  </Txt>
                </View>
              </View>
              {member.you ? null : (
                <View style={shared.row}>
                  <PressScale
                    disabled={busy}
                    accessibilityLabel={`Make ${member.email} ${member.role === "admin" ? "an employee" : "an admin"}`}
                    onPress={() =>
                      void run(() =>
                        api.setTeamRole(
                          wallId,
                          member.userId,
                          member.role === "admin" ? "employee" : "admin",
                        ),
                      )
                    }
                    style={shared.outline}
                  >
                    <Txt kind="strong">
                      {member.role === "admin" ? "Make employee" : "Make admin"}
                    </Txt>
                  </PressScale>
                  <PressScale
                    disabled={busy}
                    accessibilityLabel={`Take ${member.email} off the team`}
                    onPress={() =>
                      void run(() => api.removeFromTeam(wallId, member.userId))
                    }
                    style={[shared.outline, { borderColor: colors.error }]}
                  >
                    <Txt kind="strong" style={{ color: colors.error }}>
                      Remove
                    </Txt>
                  </PressScale>
                </View>
              )}
            </View>
          ))}
          {team?.invites.map((invite) => (
            <View key={invite.id} style={shared.row}>
              <View style={shared.grow}>
                <Txt kind="strong">{invite.email}</Txt>
                <Txt kind="soft">
                  Invited as {ROLE[invite.role].toLowerCase()}, code good until{" "}
                  {new Date(invite.expiresAt).toLocaleDateString()}
                </Txt>
              </View>
              <PressScale
                disabled={busy}
                accessibilityLabel={`Cancel the invitation to ${invite.email}`}
                onPress={() =>
                  void run(() => api.cancelTeamInvite(wallId, invite.id))
                }
                style={shared.outline}
              >
                <Txt kind="strong">Cancel</Txt>
              </PressScale>
            </View>
          ))}
        </SkeletonHandoff>
      )}

      <Txt kind="strong">Add someone</Txt>
      <TextInput
        value={email}
        onChangeText={setEmail}
        placeholder="Their email address"
        placeholderTextColor={colors.text}
        accessibilityLabel="Email of the person to add"
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="email-address"
        maxLength={254}
        style={shared.input}
      />
      <View
        style={shared.row}
        accessibilityRole="radiogroup"
        accessibilityLabel="What they will be"
      >
        {(["employee", "admin"] as const).map((each) => (
          <PressScale
            key={each}
            accessibilityRole="radio"
            accessibilityState={{ selected: role === each }}
            onPress={() => setRole(each)}
            style={[
              shared.outline,
              shared.grow,
              role === each && { backgroundColor: colors.navy },
            ]}
          >
            <Txt kind="strong" style={role === each ? shared.white : undefined}>
              {ROLE[each]}
            </Txt>
          </PressScale>
        ))}
      </View>
      <PressScale
        disabled={busy || !email.trim()}
        onPress={() => void add()}
        style={[shared.solid, (busy || !email.trim()) && shared.off]}
      >
        <Txt kind="strong" style={shared.white}>
          Add to the team
        </Txt>
      </PressScale>
      <Txt kind="soft">
        Add only someone you know works here. A person with no Coverdit account
        yet is emailed a one-time code to set up their sign-in.
      </Txt>
      {note ? (
        <Txt
          style={note.bad ? shared.error : { fontFamily: "Bold" }}
          accessibilityLiveRegion="assertive"
        >
          {note.text}
        </Txt>
      ) : null}
    </View>
  );
}
