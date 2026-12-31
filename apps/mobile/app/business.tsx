import {
  LOGO_MAX_BYTES,
  LogoTypeSchema,
  type LogoUpload,
  type MerchantCategory,
  type OrganizationType,
  SignupRequestSchema,
  emailSuggestion,
} from "@coverdit/shared";
import { PressScale, RiseIn, StepProgress, colors, radius } from "@coverdit/ui";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, StyleSheet, TextInput, View } from "react-native";
import { AddressField } from "../components/AddressField";
import { Screen } from "../components/Screen";
import { Txt } from "../components/Txt";
import { ApiError, api } from "../lib/api";
import { useConfig } from "../lib/config";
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
  { value: "farm", label: "Community farm" },
  { value: "gas_station", label: "Gas station" },
  { value: "other", label: "Something else" },
];

// The same words the website uses for each field.
const MESSAGES: Record<string, string> = {
  organizationName: "Enter the name of your business or group.",
  organizationType: "Choose how many locations you have.",
  category: "Choose what kind of place it is.",
  categoryOther: "Tell us what kind of place it is.",
  contactName: "Enter your name.",
  email: "Enter an email address, like you@example.org.",
  address: "Enter the street address.",
  city: "Enter the city.",
  state: "Enter the state as two letters, like GA.",
  postalCode: "Enter a 5-digit ZIP code.",
  websiteUrl: "Enter the full address, starting with https://",
};

// The form in four short steps, and which answers belong to each. The website's
// business sign-up uses the same steps.
const STEPS = [
  "Your business",
  "Where and when",
  "About you",
  "Finishing touches",
];
const STEP_OF: Record<string, number> = {
  websiteUrl: 1,
  organizationName: 1,
  organizationType: 1,
  category: 1,
  categoryOther: 1,
  address: 2,
  city: 2,
  state: 2,
  postalCode: 2,
  hours: 2,
  contactName: 3,
  email: 3,
  phone: 3,
  description: 4,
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
  const { account, refresh } = useSession();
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
  const [hours, setHours] = useState("");
  const [categoryOther, setCategoryOther] = useState("");
  const [step, setStep] = useState(1);
  const [canPrefill, setCanPrefill] = useState(false);
  const [filling, setFilling] = useState(false);
  const [fillNote, setFillNote] = useState<string | null>(null);
  const [emailed, setEmailed] = useState(false);

  // Offer "fill in from my website" only when the server has it switched on.
  useEffect(() => {
    let current = true;
    api
      .signupPrefillStatus()
      .then((status) => {
        if (current) setCanPrefill(status.enabled);
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, []);

  const fillFromWebsite = async () => {
    let url = websiteUrl.trim();
    if (url && !/^https?:\/\//i.test(url)) url = `https://${url}`;
    if (!/^https?:\/\/[^\s]+\.[^\s]+$/i.test(url)) {
      return setErrors({ ...errors, websiteUrl: MESSAGES.websiteUrl ?? "" });
    }
    setWebsiteUrl(url);
    setErrors({ ...errors, websiteUrl: "" });
    setFilling(true);
    setFillNote("Reading your website…");
    try {
      const { suggestion } = await api.signupPrefill(url);
      // Only empty answers are filled, so nothing typed is ever replaced.
      let filled = 0;
      const put = (
        value: string | null,
        now: string,
        set: (text: string) => void,
      ) => {
        if (!value || now.trim()) return;
        set(value);
        filled += 1;
      };
      put(suggestion.organizationName, organizationName, setOrganizationName);
      put(suggestion.address, address, setAddress);
      put(suggestion.city, city, setCity);
      put(suggestion.state, state, setState);
      put(suggestion.postalCode, postalCode, setPostalCode);
      put(suggestion.phone, phone, setPhone);
      put(suggestion.hours, hours, setHours);
      put(suggestion.description, description, setDescription);
      if (suggestion.category && !category) {
        setCategory(suggestion.category);
        filled += 1;
      }
      setFillNote(
        filled > 0
          ? `We filled in ${filled} ${filled === 1 ? "detail" : "details"} from your website. Check each one as you go.`
          : "We could not find your details on that page. Fill them in below.",
      );
    } catch (err) {
      setFillNote(
        err instanceof ApiError && err.code === "too_many"
          ? "That is enough for now. Fill in your details below."
          : "We could not read that website. Fill in your details below.",
      );
    } finally {
      setFilling(false);
    }
  };
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  // The logo goes with the form, as it does on the website.
  const logoAllowed = useConfig().config.settings.business.logoUploadEnabled;
  const [logo, setLogo] = useState<(LogoUpload & { uri: string }) | null>(null);
  const [logoProblem, setLogoProblem] = useState<string | null>(null);
  const chooseLogo = async () => {
    setLogoProblem(null);
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      // A square crop and a small file: a logo is shown small.
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.3,
      base64: true,
    }).catch(() => null);
    const file = result?.assets?.[0];
    if (!file) return;
    const type = LogoTypeSchema.safeParse(file.mimeType ?? "image/jpeg");
    if (!file.base64 || !type.success) {
      return setLogoProblem(
        "We could not use that picture. Choose a PNG or JPG.",
      );
    }
    // Three bytes travel as four characters.
    if (file.base64.length > Math.ceil(LOGO_MAX_BYTES / 3) * 4) {
      return setLogoProblem(
        'That picture is too large to send with the form. Crop it closer or choose a smaller one. You can also add it after you send this, under "Your business".',
      );
    }
    setLogo({ type: type.data, data: file.base64, uri: file.uri });
  };

  const optional = (text: string) => text.trim() || undefined;
  const check = () =>
    SignupRequestSchema.safeParse({
      kind: "organization",
      organizationName,
      organizationType: organizationType ?? "",
      category: category ?? "",
      categoryOther: category === "other" ? optional(categoryOther) : undefined,
      contactName,
      email,
      phone: optional(phone),
      address,
      city,
      state,
      postalCode,
      websiteUrl: optional(websiteUrl),
      description: optional(description),
      hours: optional(hours),
      logo: logo ? { type: logo.type, data: logo.data } : undefined,
      source: "app",
    });
  // What is wrong with the answers, by field. `only` keeps it to one step.
  const problems = (only?: number) => {
    const parsed = check();
    const found: Record<string, string> = {};
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const name = String(issue.path[0] ?? "");
        if (only && STEP_OF[name] !== only) continue;
        found[name] ??= MESSAGES[name] ?? "Check this.";
      }
    }
    // A slip such as ".con" gets the address that was probably meant.
    const meant = emailSuggestion(email);
    if (found.email && meant) {
      found.email = `That email looks mistyped. Did you mean ${meant}?`;
    }
    // The form asks for this; the API leaves it optional for older app versions.
    if (
      category === "other" &&
      !categoryOther.trim() &&
      (!only || only === 1)
    ) {
      found.categoryOther = MESSAGES.categoryOther ?? "Check this.";
    }
    return found;
  };

  const next = () => {
    const found = problems(step);
    setErrors(found);
    if (Object.keys(found).length > 0) {
      return setProblem(
        "Some answers need another look. They are marked above.",
      );
    }
    setProblem(null);
    setStep(step + 1);
  };

  const submit = async () => {
    if (busy) return;
    const parsed = check();
    if (!parsed.success) {
      const found = problems();
      setErrors(found);
      // Go back to the earliest step that has something to fix.
      setStep(
        Math.min(...Object.keys(found).map((name) => STEP_OF[name] ?? 4)),
      );
      setProblem("Some answers need another look. They are marked above.");
      return;
    }
    setErrors({});
    setProblem(null);
    setBusy(true);
    try {
      const result = await api.signup(parsed.data);
      setEmailed(result.confirmation);
      // Signed in, this account now runs a business: the app shows that side.
      await refresh();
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
          {emailed ? (
            <Txt>
              We sent a confirmation to {email.trim()}. If you do not see it,
              check your spam folder.
            </Txt>
          ) : null}
          <Txt kind="soft">
            Once it is approved, you will be on the partner map.
          </Txt>
          {account ? (
            <Txt>
              It is linked to this account. You can get your wall ready now
              under "Your business": add what you offer, your logo, and when
              people can pick up. None of it is public until you are approved.
            </Txt>
          ) : (
            <Txt>
              You do not need an account yet. The email we sent to{" "}
              {email.trim()} has a link and a code to set up your sign-in. Then
              you can get your wall ready under "Your business" while you wait.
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
      <PressScale
        onPress={step > 1 ? () => setStep(step - 1) : back}
        accessibilityRole="button"
        style={styles.back}
      >
        <Txt kind="strong" style={styles.link}>
          Back
        </Txt>
      </PressScale>
      <Txt kind="h1">Sign up your business</Txt>
      <View style={styles.field}>
        <Txt kind="strong" accessibilityLiveRegion="polite">
          Step {step} of {STEPS.length}: {STEPS[step - 1]}
        </Txt>
        <StepProgress step={step} of={STEPS.length} />
      </View>

      {/* A new key each step, so its fields rise into place. */}
      <RiseIn key={step} style={styles.step}>
        {step === 1 ? (
          <>
            <Txt kind="soft">
              Neighbors pay ahead, you serve. Joining is free and takes a few
              minutes.
            </Txt>
            {field(
              "websiteUrl",
              "Your website (optional)",
              websiteUrl,
              setWebsiteUrl,
              {
                keyboardType: "url",
                autoCapitalize: "none",
                autoCorrect: false,
                placeholder: "https://",
                maxLength: 200,
              },
            )}
            {canPrefill ? (
              <PressScale
                disabled={filling}
                onPress={() => void fillFromWebsite()}
                accessibilityRole="button"
                style={[shared.outline, filling && shared.off]}
              >
                {filling ? (
                  <ActivityIndicator color={colors.navy} />
                ) : (
                  <Txt kind="strong">Fill in my details from it</Txt>
                )}
              </PressScale>
            ) : null}
            {fillNote ? (
              <Txt kind="soft" accessibilityLiveRegion="polite">
                {fillNote}
              </Txt>
            ) : null}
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
            {category === "other"
              ? field(
                  "categoryOther",
                  "Tell us what kind of place",
                  categoryOther,
                  setCategoryOther,
                  { placeholder: "Bike repair shop", maxLength: 60 },
                )
              : null}
          </>
        ) : null}

        {step === 2 ? (
          <>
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
            {field("hours", "Opening hours (optional)", hours, setHours, {
              placeholder: "Mon to Fri 8am to 6pm",
              maxLength: 200,
            })}
          </>
        ) : null}

        {step === 3 ? (
          <>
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
          </>
        ) : null}

        {step === 4 ? (
          <>
            {field(
              "description",
              "One line about you (optional)",
              description,
              setDescription,
              { maxLength: 140 },
            )}
            <Txt kind="soft">Shown on the map.</Txt>
            {logoAllowed ? (
              <View style={{ gap: 8 }}>
                <Txt kind="strong">Your logo (optional)</Txt>
                {logo ? (
                  <Image
                    source={{ uri: logo.uri }}
                    style={{ width: 96, height: 96, borderRadius: radius }}
                    contentFit="cover"
                    accessibilityLabel="The logo you chose"
                  />
                ) : null}
                <View style={shared.row}>
                  <PressScale
                    disabled={busy}
                    onPress={() => void chooseLogo()}
                    style={shared.outline}
                  >
                    <Txt kind="strong">
                      {logo ? "Choose a different one" : "Add your logo"}
                    </Txt>
                  </PressScale>
                  {logo ? (
                    <PressScale
                      disabled={busy}
                      accessibilityLabel="Remove logo"
                      onPress={() => setLogo(null)}
                      style={shared.outline}
                    >
                      <Txt kind="soft">Remove</Txt>
                    </PressScale>
                  ) : null}
                </View>
                {logoProblem ? (
                  <Txt style={shared.error} accessibilityLiveRegion="assertive">
                    {logoProblem}
                  </Txt>
                ) : (
                  <Txt kind="soft">
                    A square picture works best. You can change it later under
                    "Your business".
                  </Txt>
                )}
              </View>
            ) : (
              <Txt kind="soft">
                You can add your logo after you send this, under "Your
                business".
              </Txt>
            )}
          </>
        ) : null}
      </RiseIn>

      {problem ? (
        <Txt style={styles.error} accessibilityLiveRegion="assertive">
          {problem}
        </Txt>
      ) : null}
      <PressScale
        disabled={busy}
        onPress={() => void (step < STEPS.length ? next() : submit())}
        accessibilityRole="button"
        style={styles.submit}
      >
        {busy ? (
          <ActivityIndicator color={colors.navy} />
        ) : (
          <Txt kind="strong">
            {step < STEPS.length ? "Next" : "Send my sign-up"}
          </Txt>
        )}
      </PressScale>
    </Screen>
  );
}

const styles = StyleSheet.create({
  back: { alignSelf: "flex-start", minHeight: 44, justifyContent: "center" },
  link: { color: colors.link },
  field: { gap: 6 },
  step: { gap: 16 },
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
