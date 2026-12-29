import {
  ButtonProgress,
  type ButtonProgressState,
  PressScale,
  RiseIn,
  SkeletonHandoff,
  ToggleSquash,
  colors,
  radius,
} from "@coverdit/ui";
import { router } from "expo-router";
import type { ReactNode } from "react";
import { StyleSheet, TextInput, type TextInputProps, View } from "react-native";
import { useAdmin } from "../../lib/admin";
import type { Tone } from "../../lib/adminWords";
import { Txt } from "../Txt";

export function TextLink({
  label,
  onPress,
}: { label: string; onPress: () => void }) {
  return (
    <PressScale onPress={onPress} style={styles.link}>
      <Txt kind="strong" style={{ color: colors.link }}>
        {label}
      </Txt>
    </PressScale>
  );
}

// The top of every admin tab.
export function AdminHeader({ title }: { title: string }) {
  const { email, signOut } = useAdmin();
  return (
    <View>
      <View style={styles.row}>
        <TextLink
          label="Back to the app"
          onPress={() => router.dismissTo("/account")}
        />
        <TextLink label="Sign out" onPress={() => void signOut()} />
      </View>
      <Txt kind="h1">{title}</Txt>
      <Txt kind="soft">{email}</Txt>
    </View>
  );
}

export function Tag({ text, tone = "plain" }: { text: string; tone?: Tone }) {
  return (
    <View style={[styles.tag, tones[tone]]}>
      <Txt style={styles.tagText}>{text}</Txt>
    </View>
  );
}

export function Field({
  label,
  style,
  ...rest
}: TextInputProps & { label: string }) {
  return (
    <View style={styles.field}>
      <Txt kind="strong">{label}</Txt>
      <TextInput
        accessibilityLabel={label}
        autoCorrect={rest.multiline}
        {...rest}
        style={[styles.input, rest.multiline && styles.tall, style]}
      />
    </View>
  );
}

export function SwitchRow({
  label,
  value,
  onChange,
}: { label: string; value: boolean; onChange: (value: boolean) => void }) {
  return (
    <View style={styles.row}>
      <Txt style={styles.grow}>{label}</Txt>
      <ToggleSquash label={label} value={value} onChange={onChange} />
    </View>
  );
}

export function Problem({ children }: { children: ReactNode }) {
  return children ? (
    <RiseIn>
      <Txt style={styles.problem} accessibilityLiveRegion="assertive">
        {children}
      </Txt>
    </RiseIn>
  ) : null;
}

export function OutlineButton({
  label,
  onPress,
  disabled,
}: { label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <PressScale onPress={onPress} disabled={disabled} style={styles.outline}>
      <Txt kind="strong" style={styles.center}>
        {label}
      </Txt>
    </PressScale>
  );
}

// Shows a form once it has loaded, and what to do when it has not.
export function FormBody({
  loading,
  failed,
  onRetry,
  children,
}: {
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
  children: ReactNode;
}) {
  if (failed) {
    return (
      <>
        <Txt>We couldn't load this. Check your connection.</Txt>
        <OutlineButton label="Try again" onPress={onRetry} />
      </>
    );
  }
  return (
    <SkeletonHandoff loading={loading} rows={5} rowHeight={64}>
      {loading ? null : <View style={styles.form}>{children}</View>}
    </SkeletonHandoff>
  );
}

// The end of a settings form.
export function SaveBar({
  state,
  dirty,
  problem,
  doneText,
  onSave,
  onDiscard,
}: {
  state: ButtonProgressState;
  dirty: boolean;
  problem: string | null;
  doneText: string;
  onSave: () => void;
  onDiscard: () => void;
}) {
  return (
    <View style={styles.form}>
      <Problem>{problem}</Problem>
      <ButtonProgress
        state={state}
        onPress={onSave}
        disabled={!dirty && state === "idle"}
        label="Save changes"
        busyLabel="Saving"
        doneLabel="Saved"
      >
        <Txt kind="strong" style={{ color: colors.white }}>
          Save changes
        </Txt>
      </ButtonProgress>
      {state === "done" ? (
        <Txt kind="soft" accessibilityLiveRegion="polite">
          {doneText}
        </Txt>
      ) : null}
      {dirty && state === "idle" ? (
        <TextLink label="Discard my changes" onPress={onDiscard} />
      ) : null}
    </View>
  );
}

const tones = StyleSheet.create({
  plain: { backgroundColor: colors.mist },
  good: { backgroundColor: "#dcebe6" },
  waiting: { backgroundColor: colors.cream },
});

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 16,
    minHeight: 48,
  },
  grow: { flex: 1 },
  link: { minHeight: 44, justifyContent: "center", alignSelf: "flex-start" },
  tag: { borderRadius: 8, paddingHorizontal: 10, paddingVertical: 3 },
  tagText: { fontFamily: "Bold", fontSize: 14, lineHeight: 20 },
  form: { gap: 16 },
  field: { gap: 6 },
  input: {
    minHeight: 54,
    borderWidth: 1.5,
    borderColor: colors.field,
    borderRadius: radius,
    backgroundColor: colors.white,
    paddingHorizontal: 16,
    paddingVertical: 12,
    fontFamily: "Regular",
    fontSize: 17,
    color: colors.navy,
  },
  tall: { minHeight: 110, textAlignVertical: "top" },
  problem: { color: colors.error, fontFamily: "Bold" },
  outline: {
    minHeight: 54,
    borderRadius: radius,
    borderWidth: 1.5,
    borderColor: colors.navy,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  center: { textAlign: "center" },
});
