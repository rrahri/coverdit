import {
  type SiteSettings,
  SiteSettingsSchema,
  TEAM_MAX,
} from "@coverdit/shared";
import { RiseIn, colors, radius } from "@coverdit/ui";
import { StyleSheet, View } from "react-native";
import { Screen } from "../../../components/Screen";
import { Txt } from "../../../components/Txt";
import {
  AdminHeader,
  Field,
  FormBody,
  OutlineButton,
  SaveBar,
  SwitchRow,
  TextLink,
} from "../../../components/admin/parts";
import { useAdmin } from "../../../lib/admin";
import { useAdminForm } from "../../../lib/adminForm";
import { ApiError } from "../../../lib/api";

// Each person gets a key, so removing one does not mix up the others' boxes.
type Person = SiteSettings["team"][number] & { key: string };
type Form = Omit<SiteSettings, "team"> & { team: Person[] };

let made = 0;
const newKey = () => `new-${++made}`;

function explain(err: unknown): string {
  if (!(err instanceof ApiError) || err.status !== 400) {
    return "That did not save. Try again.";
  }
  const has = (start: string) => err.fields.some((f) => f.startsWith(start));
  const wrong = [
    has("trust") &&
      "a trust signal needs a heading and a sentence before it can be shown",
    has("contactEmail") && "the email must be a real address or empty",
    has("about") && "the About text is too long",
    has("team") && "check the people on the team",
  ].filter(Boolean);
  return wrong.length
    ? `Not saved: ${wrong.join("; ")}.`
    : "That did not save. Try again.";
}

export default function WebsiteSettings() {
  const { call } = useAdmin();
  const { form, change, ...f } = useAdminForm<SiteSettings, Form>({
    name: "website",
    load: () => call(SiteSettingsSchema, "/settings"),
    save: (body) =>
      call(SiteSettingsSchema, "/settings", { method: "PUT", body }),
    toForm: (s) => ({
      ...s,
      team: s.team.map((person, i) => ({ ...person, key: `saved-${i}` })),
    }),
    fromForm: (s) => ({
      ...s,
      contactEmail: s.contactEmail.trim(),
      // Someone left with no name is dropped, so an accidental tap on "Add a person"
      // is harmless.
      team: s.team
        .filter((person) => person.name.trim())
        .map(({ key, ...person }) => person),
    }),
    explain,
  });

  return (
    <Screen form>
      <AdminHeader title="Website" />
      <FormBody
        loading={!form}
        failed={f.failed}
        onRetry={() => void f.reload()}
      >
        {form ? (
          <>
            <Txt kind="h2">Trust signals</Txt>
            <Txt kind="soft">
              Shown on the home page. Only switch one on when it is true and you
              can back it up.
            </Txt>
            {form.trust.map((signal, i) => {
              const edit = (part: Partial<typeof signal>) =>
                change({
                  trust: form.trust.map((s, at) =>
                    at === i ? { ...s, ...part } : s,
                  ),
                });
              return (
                // There are always three, in a fixed order.
                // biome-ignore lint/suspicious/noArrayIndexKey: fixed order
                <View key={i} style={styles.card}>
                  <SwitchRow
                    label={`Show “${signal.title || `Trust signal ${i + 1}`}”`}
                    value={signal.enabled}
                    onChange={(enabled) => edit({ enabled })}
                  />
                  <Field
                    label="Heading"
                    value={signal.title}
                    maxLength={60}
                    onChangeText={(title) => edit({ title })}
                  />
                  <Field
                    label="One sentence"
                    value={signal.text}
                    maxLength={200}
                    multiline
                    onChangeText={(text) => edit({ text })}
                  />
                </View>
              );
            })}

            <Txt kind="h2">Contact email</Txt>
            <Field
              label="Shown at the bottom of every page. Empty hides it."
              value={form.contactEmail}
              maxLength={254}
              keyboardType="email-address"
              autoCapitalize="none"
              onChangeText={(contactEmail) => change({ contactEmail })}
            />

            <Txt kind="h2">About page</Txt>
            <Field
              label="Leave a blank line between paragraphs"
              value={form.about}
              maxLength={3000}
              multiline
              // The page itself scrolls, so the box grows with the text.
              scrollEnabled={false}
              onChangeText={(about) => change({ about })}
            />
            <Txt kind="soft">
              Leave it empty to keep the text the page comes with.
            </Txt>

            <Txt kind="h2">Team page</Txt>
            <Txt kind="soft">With nobody here, the page is hidden.</Txt>
            {form.team.map((person, i) => {
              const edit = (part: Partial<Person>) =>
                change({
                  team: form.team.map((p) =>
                    p.key === person.key ? { ...p, ...part } : p,
                  ),
                });
              return (
                <RiseIn key={person.key} style={styles.card}>
                  <Field
                    label="Name"
                    value={person.name}
                    maxLength={80}
                    onChangeText={(name) => edit({ name })}
                  />
                  <Field
                    label="Role"
                    value={person.role}
                    maxLength={80}
                    onChangeText={(role) => edit({ role })}
                  />
                  <Field
                    label="A few sentences"
                    value={person.bio}
                    maxLength={400}
                    multiline
                    onChangeText={(bio) => edit({ bio })}
                  />
                  <TextLink
                    label={`Remove ${person.name || `person ${i + 1}`}`}
                    onPress={() =>
                      change({
                        team: form.team.filter((p) => p.key !== person.key),
                      })
                    }
                  />
                </RiseIn>
              );
            })}
            {form.team.length < TEAM_MAX ? (
              <OutlineButton
                label="Add a person"
                onPress={() =>
                  change({
                    team: [
                      ...form.team,
                      { key: newKey(), name: "", role: "", bio: "" },
                    ],
                  })
                }
              />
            ) : null}
            <SaveBar
              state={f.state}
              dirty={f.dirty}
              problem={f.problem}
              doneText="The website picks it up within a minute."
              onSave={() => void f.submit()}
              onDiscard={f.discard}
            />
          </>
        ) : null}
      </FormBody>
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: 12,
    padding: 16,
    borderRadius: radius,
    backgroundColor: colors.mist,
  },
});
