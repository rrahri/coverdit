import { type AppSettings, AppSettingsSchema } from "@coverdit/shared";
import { Platform } from "react-native";
import { Screen } from "../../../components/Screen";
import { Txt } from "../../../components/Txt";
import {
  AdminHeader,
  Field,
  FormBody,
  SaveBar,
  SwitchRow,
} from "../../../components/admin/parts";
import { useAdmin } from "../../../lib/admin";
import { useAdminForm } from "../../../lib/adminForm";
import { ApiError } from "../../../lib/api";
import { centsFromText } from "../../../lib/format";

// Numbers stay as typed until saving, so "12." is not fought while typing.
const toForm = ({ payments, welcome, loading, motion }: AppSettings) => ({
  payOn: payments.enabled,
  presets: payments.presetCents.map((c) => c / 100).join(", "),
  min: String(payments.minCents / 100),
  max: String(payments.maxCents / 100),
  tips: payments.tipPercents.join(", "),
  tip: String(payments.defaultTipPercent),
  videoOn: welcome.videoEnabled,
  videoUrl: welcome.videoUrl,
  logoOn: loading.videoEnabled,
  logoMax: String(loading.maxMs / 1000),
  motionOn: motion.enabled,
  haptics: motion.haptics,
  speed: String(motion.speed),
});
type Form = ReturnType<typeof toForm>;

// Anything that is not a number is sent as null, which the API refuses by name.
const number = (text: string) => {
  const value = text.trim() ? Number(text) : Number.NaN;
  return Number.isFinite(value) ? value : null;
};
const list = (text: string) =>
  text
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
const milliseconds = (text: string) => {
  const seconds = number(text);
  return seconds === null ? null : Math.round(seconds * 1000);
};
const fromForm = (f: Form) => ({
  payments: {
    enabled: f.payOn,
    presetCents: list(f.presets).map(centsFromText),
    minCents: centsFromText(f.min),
    maxCents: centsFromText(f.max),
    tipPercents: list(f.tips).map(number),
    defaultTipPercent: number(f.tip),
  },
  welcome: { videoEnabled: f.videoOn, videoUrl: f.videoUrl.trim() },
  loading: { videoEnabled: f.logoOn, maxMs: milliseconds(f.logoMax) },
  motion: {
    enabled: f.motionOn,
    haptics: f.haptics,
    speed: number(f.speed),
  },
});

const FIELDS = [
  [
    "payments.presetCents",
    "the suggested amounts (up to four, each between the smallest and largest gift)",
  ],
  [
    "payments.minCents",
    "the smallest gift (at least $1, and not more than the largest)",
  ],
  ["payments.maxCents", "the largest gift (up to $1,000)"],
  [
    "payments.tipPercents",
    "the percent choices (up to four whole numbers, 0 to 30)",
  ],
  [
    "payments.defaultTipPercent",
    "the percent chosen at first (it must be one of the choices)",
  ],
  ["welcome.videoUrl", "the video address (it must start with https://)"],
  ["loading.maxMs", "the longest wait (0 to 6 seconds)"],
  ["motion.speed", "the length of animations (0.5 to 2)"],
] as const;

function explain(err: unknown): string {
  const fields = err instanceof ApiError ? err.fields : [];
  const wrong = FIELDS.filter(([path]) =>
    fields.some((field) => field.startsWith(path)),
  ).map(([, words]) => words);
  return wrong.length
    ? `Check ${wrong.join("; ")}.`
    : "That did not save. Try again.";
}

// The number pads have no comma.
const listKeys = Platform.OS === "ios" ? "numbers-and-punctuation" : "default";

export default function AppSettingsScreen() {
  const { call } = useAdmin();
  const { form, change, ...f } = useAdminForm<AppSettings, Form>({
    name: "app",
    load: () => call(AppSettingsSchema, "/app-settings"),
    save: (body) =>
      call(AppSettingsSchema, "/app-settings", { method: "PUT", body }),
    toForm,
    fromForm,
    explain,
  });

  return (
    <Screen form>
      <AdminHeader title="App" />
      <Txt kind="soft">
        These change the app on everyone's phone the next time it is opened.
      </Txt>
      <FormBody
        loading={!form}
        failed={f.failed}
        onRetry={() => void f.reload()}
      >
        {form ? (
          <>
            <Txt kind="h2">Giving</Txt>
            <SwitchRow
              label="People can give in the app"
              value={form.payOn}
              onChange={(payOn) => change({ payOn })}
            />
            <Txt kind="soft">
              Keep this off until Stripe is set up and Apple has approved
              Coverdit to accept gifts in the app.
            </Txt>
            <Field
              label="Suggested amounts, in dollars, with commas"
              value={form.presets}
              maxLength={40}
              keyboardType={listKeys}
              onChangeText={(presets) => change({ presets })}
            />
            <Field
              label="Smallest gift, in dollars"
              value={form.min}
              maxLength={8}
              keyboardType="decimal-pad"
              onChangeText={(min) => change({ min })}
            />
            <Field
              label="Largest gift, in dollars"
              value={form.max}
              maxLength={8}
              keyboardType="decimal-pad"
              onChangeText={(max) => change({ max })}
            />
            <Field
              label="Choices for “Help run Coverdit”, in percent, with commas"
              value={form.tips}
              maxLength={20}
              keyboardType={listKeys}
              onChangeText={(tips) => change({ tips })}
            />
            <Field
              label="Percent chosen at first"
              value={form.tip}
              maxLength={2}
              keyboardType="number-pad"
              onChangeText={(tip) => change({ tip })}
            />

            <Txt kind="h2">Sign-in screen video</Txt>
            <SwitchRow
              label="Play a video behind the sign-in screen"
              value={form.videoOn}
              onChange={(videoOn) => change({ videoOn })}
            />
            <Field
              label="Web address of another video (MP4)"
              value={form.videoUrl}
              maxLength={300}
              keyboardType="url"
              autoCapitalize="none"
              onChangeText={(videoUrl) => change({ videoUrl })}
            />
            <Txt kind="soft">
              Leave it empty to play the video that comes with the app.
            </Txt>

            <Txt kind="h2">Loading screen</Txt>
            <SwitchRow
              label="Play the logo video when the app opens"
              value={form.logoOn}
              onChange={(logoOn) => change({ logoOn })}
            />
            <Field
              label="Longest wait, in seconds (0 to 6)"
              value={form.logoMax}
              maxLength={4}
              keyboardType="decimal-pad"
              onChangeText={(logoMax) => change({ logoMax })}
            />

            <Txt kind="h2">Movement</Txt>
            <SwitchRow
              label="Animate buttons, tabs and amounts"
              value={form.motionOn}
              onChange={(motionOn) => change({ motionOn })}
            />
            <SwitchRow
              label="Small vibrations on taps"
              value={form.haptics}
              onChange={(haptics) => change({ haptics })}
            />
            <Field
              label="Length of animations (1 is normal, 0.5 to 2)"
              value={form.speed}
              maxLength={4}
              keyboardType="decimal-pad"
              onChangeText={(speed) => change({ speed })}
            />
            <SaveBar
              state={f.state}
              dirty={f.dirty}
              problem={f.problem}
              doneText="Phones pick it up the next time the app is opened."
              onSave={() => void f.submit()}
              onDiscard={f.discard}
            />
          </>
        ) : null}
      </FormBody>
    </Screen>
  );
}
