import {
  ButtonProgress,
  HoldToConfirm,
  RiseIn,
  SkeletonHandoff,
  colors,
} from "@coverdit/ui";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Linking, StyleSheet, View } from "react-native";
import { Screen } from "../../../components/Screen";
import { Txt } from "../../../components/Txt";
import { Logo } from "../../../components/admin/Logo";
import {
  OutlineButton,
  Problem,
  SwitchRow,
  Tag,
  TextLink,
} from "../../../components/admin/parts";
import { useAdmin } from "../../../lib/admin";
import {
  CATEGORY,
  KIND,
  ORG_TYPE,
  hasPin,
  isOrg,
  statusTags,
  title,
  when,
} from "../../../lib/adminWords";
import { ApiError } from "../../../lib/api";
import { openDirections } from "../../../lib/places";

export default function SignupScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { signups, signupsFailed, loadSignups, call } = useAdmin();
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const signup = signups?.find((s) => s.id === id);

  // Opened from a link, there is no list yet.
  useEffect(() => {
    if (!signups) void loadSignups();
  }, [signups, loadSignups]);

  const back = (
    <TextLink
      label="Back to sign-ups"
      onPress={() => router.dismissTo("/admin")}
    />
  );
  if (!signup) {
    return (
      <Screen>
        {back}
        {signups || signupsFailed ? (
          <>
            <Txt>
              {signups
                ? "This sign-up is no longer there."
                : "We couldn't load this. Check your connection."}
            </Txt>
            <OutlineButton
              label="Try again"
              onPress={() => void loadSignups()}
            />
          </>
        ) : (
          <SkeletonHandoff loading rows={4} rowHeight={72}>
            {null}
          </SkeletonHandoff>
        )}
      </Screen>
    );
  }

  const act = async (path: string, done: string, body?: unknown) => {
    if (busy) return;
    setBusy(path);
    setNote(null);
    setProblem(null);
    try {
      await call(null, `/signups/${signup.id}/${path}`, {
        method: "POST",
        body,
      });
      await loadSignups();
      setNote(done);
    } catch (err) {
      setProblem(
        err instanceof ApiError && err.status === 422
          ? "That address was not found. Place the pin by hand instead."
          : "That did not save. Try again.",
      );
    } finally {
      setBusy(null);
    }
  };

  const name = title(signup);
  const { address, city, state, postalCode, phone, website } = signup;
  const org = isOrg(signup);
  // Typed by whoever signed up, so only open what is plainly a web address.
  const site = website && /^https?:\/\//i.test(website) ? website : null;
  const open = (url: string) =>
    void Linking.openURL(url).catch(() =>
      setProblem("This phone could not open that."),
    );
  const labels = [
    KIND[signup.kind],
    org && signup.organizationType ? ORG_TYPE[signup.organizationType] : null,
    org && signup.category ? CATEGORY[signup.category] : null,
    signup.source ? `From: ${signup.source}` : null,
  ].filter((text): text is string => Boolean(text));

  return (
    <Screen>
      {back}
      <View style={styles.top}>
        <Logo signup={signup} size={88} />
        <View style={styles.grow}>
          <Txt kind="h1">{name}</Txt>
          <Txt kind="soft">Signed up {when(signup.createdAt)}</Txt>
        </View>
      </View>
      <View style={styles.tags}>
        {statusTags(signup).map((tag) => (
          <Tag key={tag.text} {...tag} />
        ))}
        {labels.map((text) => (
          <Tag key={text} text={text} />
        ))}
      </View>

      {org && !signup.approvedAt ? (
        <ButtonProgress
          state={busy === "approve" ? "busy" : "idle"}
          disabled={busy !== null && busy !== "approve"}
          onPress={() =>
            void act(
              "approve",
              signup.hasLogo
                ? `${name} is approved. Its logo will show on the home page within a few minutes.`
                : `${name} is approved. It sent no logo, so nothing shows on the home page.`,
            )
          }
          label={`Approve ${name}`}
          busyLabel="Approving"
          doneLabel="Approved"
        >
          <Txt kind="strong" style={{ color: colors.white }}>
            Approve
          </Txt>
        </ButtonProgress>
      ) : null}
      {note ? (
        <RiseIn key={note}>
          <Txt style={styles.note} accessibilityLiveRegion="polite">
            {note}
          </Txt>
        </RiseIn>
      ) : null}
      <Problem>{problem}</Problem>

      <Txt kind="h2">Contact</Txt>
      {org && signup.name ? <Txt>{signup.name}</Txt> : null}
      <TextLink
        label={signup.email}
        onPress={() => open(`mailto:${encodeURIComponent(signup.email)}`)}
      />
      {phone ? (
        <TextLink
          label={phone}
          onPress={() => open(`tel:${phone.replace(/[^\d+]/g, "")}`)}
        />
      ) : null}
      {site ? (
        <TextLink label={site} onPress={() => open(site)} />
      ) : website ? (
        <Txt>{website}</Txt>
      ) : null}
      {!address && postalCode ? <Txt>ZIP code {postalCode}</Txt> : null}
      {signup.description ? <Txt>{signup.description}</Txt> : null}

      {org && address ? (
        <>
          <Txt kind="h2">Place</Txt>
          <Txt selectable>
            {address}, {city}, {state} {postalCode}
          </Txt>
          <TextLink
            label="Get directions"
            onPress={() =>
              void openDirections({
                address,
                city: city ?? "",
                state: state ?? "",
                postalCode: postalCode ?? "",
              }).catch(() => setProblem("This phone could not open a map."))
            }
          />
          <SwitchRow
            label="Show on the map once approved"
            value={signup.showOnMap}
            onChange={(showOnMap) =>
              void act(
                "map",
                showOnMap ? "Back on the map." : "Hidden from the map.",
                { showOnMap },
              )
            }
          />
          <OutlineButton
            label={hasPin(signup) ? "Move the pin" : "Place the pin by hand"}
            disabled={busy !== null}
            onPress={() => router.push(`/admin/pin/${signup.id}`)}
          />
          {hasPin(signup) ? null : (
            <OutlineButton
              label={
                busy === "geocode"
                  ? "Looking it up"
                  : "Look up the address again"
              }
              disabled={busy !== null}
              onPress={() =>
                void act("geocode", "Found it. The pin is placed.")
              }
            />
          )}
        </>
      ) : null}

      {signup.approvedAt ? (
        <>
          <Txt kind="h2" style={styles.apart}>
            Remove approval
          </Txt>
          <Txt kind="soft">
            Takes {name} off the map and its logo off the home page. You can
            approve it again later.
          </Txt>
          <HoldToConfirm
            label="Hold to remove approval"
            disabled={busy !== null}
            onConfirm={() =>
              void act("unapprove", `${name} is no longer approved.`)
            }
          />
        </>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  top: { flexDirection: "row", gap: 16, alignItems: "center" },
  grow: { flex: 1 },
  tags: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  note: { color: colors.tealDark, fontFamily: "Bold" },
  apart: { marginTop: 16 },
});
