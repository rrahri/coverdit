import {
  type MerchantCategory,
  type OrganizationType,
  SignupRequestSchema,
} from "@coverdit/shared";
import { PressScale, RiseIn, colors, radius } from "@coverdit/ui";
import { router } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, StyleSheet, TextInput, View } from "react-native";
import { AddressField } from "../components/AddressField";
import { Screen } from "../components/Screen";
import { Txt } from "../components/Txt";
import { ApiError, api } from "../lib/api";
import { useSession } from "../lib/session";
import { shared } from "../lib/styles";

const TYPES: { value: OrganizationType; label: string }[] = [
  { value: "one_location", label: "One location" },
  { value: "many_locations", label: "Many locations" },
  { value: "gives_for_free", label: "We give things for free" },
];

const CATEGORIES: { value: MerchantCategory; label: string }[] = [
  { value: "grocery", label: "Grocery store" },
  { value: "restaurant", label: "Restaurant" },
  { value: "cafe", label: "Cafe or bakery" },
  { value: "barber_salon", label: "Barber or salon" },
  { value: "clothing", label: "Clothing" },
  { value: "pharmacy", label: "Pharmacy" },
  { value: "laundry", label: "Laundry" },
  { value: "transit", label: "Transit or rides" },
  { value: "pantry", label: "Food pantry" },
  { value: "shelter", label: "Shelter or services" },
  { value: "other", label: "Something else" },
];

// The same words the website uses for each field.
const MESSAGES: Record<string, string> = {
  organizationName: "Enter the name of your business or group.",
  organizationType: "Choose how many locations you have.",
  category: "Choose what kind of place it is.",
  contactName: "Enter your name.",
  email: "Enter an email address, like you@example.org.",
  address: "Enter the street address.",
  city: "Enter the city.",
  state: "Enter the state as two letters, like GA.",
  postalCode: "Enter a 5-digit ZIP code.",
  websiteUrl: "Enter the full address, starting with https://",
};

const back = () => (router.canGoBack() ? router.back() : router.replace("/"));

function Choices<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { value: T; label: string }[];
  value: T | null;
  onChange: (value: T) => void;
}) {
  return (
    <View
      style={styles.choices}
      accessibilityRole="radiogroup"
      accessibilityLabel={label}
    >
      {options.map((option) => {
        const on = option.value === value;
        return (
          <PressScale
            key={option.value}
            accessibilityRole="radio"
            accessibilityState={{ selected: on }}
            onPress={() => onChange(option.value)}
            style={[styles.choice, on && styles.choiceOn]}
          >
            <Txt kind="strong" style={on ? styles.onText : null}>
              {option.label}
            </Txt>
          </PressScale>
        );
      })}
    </View>
  );
}

// Sign a business or group up as a partner. This sends the same sign-up the website
// does; an admin approves it before it shows on the map.
export default function Business() {
  const { account } = useSession();
  const [organizationName, setOrganizationName] = useState("");
  const [organizationType, setOrganizationType] =
    useState<OrganizationType | null>(null);
  const [category, setCategory] = useState<MerchantCategory | null>(null);
  const [contactName, setContactName] = useState(account?.name ?? "");
  const [email, setEmail] = useState(account?.email ?? "");
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState("");
  const [city, setCity] = useState("");
  const [state, setState] = useState("");
  const [postalCode, setPostalCode] = useState("");
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [description, setDescription] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  const submit = async () => {
    if (busy) return;
    const optional = (text: string) => text.trim() || undefined;
    const parsed = SignupRequestSchema.safeParse({
      kind: "organization",
      organizationName,
      organizationType: organizationType ?? "",
      category: category ?? "",
      contactName,
      email,
      phone: optional(phone),
      address,
      city,
      state,
      postalCode,
      websiteUrl: optional(websiteUrl),
      description: optional(description),
      source: "app",
    });
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const name = String(issue.path[0] ?? "");
        next[name] ??= MESSAGES[name] ?? "Check this.";
      }
      setErrors(next);
      setProblem("Some answers need another look. They are marked above.");
      return;
    }
    setErrors({});
    setProblem(null);
    setBusy(true);
    try {
      await api.signup(parsed.data);
      setDone(true);
    } catch (err) {
      setProblem(
        err instanceof ApiError && err.code === "unreachable"
          ? "We couldn't reach Coverdit. Check your connection."
          : "That did not send. Please try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <Screen>
        <RiseIn style={styles.done}>
          <Txt kind="h1">Thank you</Txt>
          <Txt>
            We have your sign-up for {organizationName.trim()}. Someone from
            Coverdit will look it over and write to {email.trim()}.
          </Txt>
          <Txt kind="soft">
            Once it is approved, you will be on the partner map.
          </Txt>
          {account ? (
            <Txt>
              It is linked to this account. You can add your logo now under
              "Your business", and manage your wall there once it is approved.
            </Txt>
          ) : (
            <Txt>
              You sent this without signing in, so Coverdit will link it to your
              account by hand after you make one. Then you can add your logo
              under "Your business".
            </Txt>
          )}
          <PressScale
            onPress={account ? () => router.replace("/manage") : back}
            accessibilityRole="button"
            style={styles.submit}
          >
            <Txt kind="strong">Done</Txt>
          </PressScale>
        </RiseIn>
      </Screen>
    );
  }

  const field = (
    name: string,
    label: string,
    value: string,
    onChangeText: (text: string) => void,
    props: React.ComponentProps<typeof TextInput> = {},
  ) => (
    <View style={styles.field}>
      <Txt kind="strong">{label}</Txt>
      <TextInput
        value={value}
        onChangeText={onChangeText}
        accessibilityLabel={label}
        placeholderTextColor={colors.text}
        style={[styles.input, errors[name] ? styles.invalid : null]}
        {...props}
      />
      {errors[name] ? <Txt style={styles.error}>{errors[name]}</Txt> : null}
    </View>
  );

  return (
    <Screen form>
      <PressScale onPress={back} accessibilityRole="button" style={styles.back}>
        <Txt kind="strong" style={styles.link}>
          Back
        </Txt>
      </PressScale>
      <Txt kind="h1">Sign up your business</Txt>
      <Txt kind="soft">
        Neighbors pay ahead, you serve. Tell us about your business or group and
        we will be in touch.
      </Txt>
      {account ? null : (
        <View style={shared.notice}>
          <Txt style={shared.grow}>
            Sign in first, and this business is linked to your account as soon
            as Coverdit approves it.
          </Txt>
          <PressScale
            onPress={() => router.push("/welcome")}
            accessibilityRole="link"
            style={shared.outline}
          >
            <Txt kind="strong">Sign in</Txt>
          </PressScale>
        </View>
      )}

      {field(
        "organizationName",
        "Name of your business or group",
        organizationName,
        setOrganizationName,
        { autoComplete: "organization", maxLength: 120 },
      )}

      <View style={styles.field}>
        <Txt kind="strong">How many locations?</Txt>
        <Choices
          label="How many locations"
          options={TYPES}
          value={organizationType}
          onChange={setOrganizationType}
        />
        {errors.organizationType ? (
          <Txt style={styles.error}>{errors.organizationType}</Txt>
        ) : null}
      </View>

      <View style={styles.field}>
        <Txt kind="strong">What kind of place is it?</Txt>
        <Choices
          label="What kind of place"
          options={CATEGORIES}
          value={category}
          onChange={setCategory}
        />
        {errors.category ? (
          <Txt style={styles.error}>{errors.category}</Txt>
        ) : null}
      </View>

      <View style={styles.field}>
        <Txt kind="strong">Street address</Txt>
        <Txt kind="soft">
          Where people would come. We show it on the partner map once your
          sign-up is approved.
        </Txt>
        <AddressField
          value={address}
          onChangeText={setAddress}
          invalid={Boolean(errors.address)}
          onPick={(picked) => {
            setAddress(picked.address);
            setCity(picked.city);
            setState(picked.state);
            if (picked.postalCode) setPostalCode(picked.postalCode);
          }}
        />
        {errors.address ? (
          <Txt style={styles.error}>{errors.address}</Txt>
        ) : null}
      </View>
      {field("city", "City", city, setCity, {
        textContentType: "addressCity",
        autoCapitalize: "words",
        maxLength: 80,
      })}
      <View style={styles.pair}>
        <View style={styles.narrow}>
          {field(
            "state",
            "State",
            state,
            (text) => setState(text.toUpperCase()),
            {
              textContentType: "addressState",
              autoCapitalize: "characters",
              autoCorrect: false,
              maxLength: 2,
              placeholder: "GA",
            },
          )}
        </View>
        <View style={styles.grow}>
          {field("postalCode", "ZIP code", postalCode, setPostalCode, {
            textContentType: "postalCode",
            keyboardType: "number-pad",
            maxLength: 10,
          })}
        </View>
      </View>

      {field("contactName", "Your name", contactName, setContactName, {
        autoComplete: "name",
        textContentType: "name",
        maxLength: 120,
      })}
      {field("email", "Email", email, setEmail, {
        keyboardType: "email-address",
        autoCapitalize: "none",
        autoCorrect: false,
        autoComplete: "email",
        textContentType: "emailAddress",
        maxLength: 254,
      })}
      {field("phone", "Phone (optional)", phone, setPhone, {
        keyboardType: "phone-pad",
        autoComplete: "tel",
        textContentType: "telephoneNumber",
        maxLength: 32,
      })}
      {field("websiteUrl", "Website (optional)", websiteUrl, setWebsiteUrl, {
        keyboardType: "url",
        autoCapitalize: "none",
        autoCorrect: false,
        placeholder: "https://",
        maxLength: 200,
      })}
      {field(
        "description",
        "One line about you (optional)",
        description,
        setDescription,
        { maxLength: 140 },
      )}

      {problem ? (
        <Txt style={styles.error} accessibilityLiveRegion="assertive">
          {problem}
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
          <Txt kind="strong">Send my sign-up</Txt>
        )}
      </PressScale>
    </Screen>
  );
}

const styles = StyleSheet.create({
  back: { alignSelf: "flex-start", minHeight: 44, justifyContent: "center" },
  link: { color: colors.link },
  field: { gap: 6 },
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
  invalid: { borderColor: colors.error },
  error: { color: colors.error, fontFamily: "Bold" },
  choices: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  choice: {
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: 1.5,
    borderColor: colors.line,
    backgroundColor: colors.white,
  },
  choiceOn: { backgroundColor: colors.navy, borderColor: colors.navy },
  onText: { color: colors.white },
  pair: { flexDirection: "row", gap: 12 },
  narrow: { width: 96 },
  grow: { flex: 1 },
  submit: {
    minHeight: 54,
    borderRadius: radius,
    backgroundColor: colors.gold,
    alignItems: "center",
    justifyContent: "center",
  },
  done: { gap: 16 },
});
