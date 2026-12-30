import {
  PICKUP_DAYS,
  type Pickup,
  type PickupDay,
  type PickupDayRule,
  pickupClock,
  pickupLines,
  pickupMinutesFrom,
} from "@coverdit/shared";
import { PressScale, colors, radius } from "@coverdit/ui";
import { useState } from "react";
import { StyleSheet, TextInput, View } from "react-native";
import { shared } from "../lib/styles";
import { Txt } from "./Txt";

const NAMES: Record<PickupDay, string> = {
  mon: "Mon",
  tue: "Tue",
  wed: "Wed",
  thu: "Thu",
  fri: "Fri",
  sat: "Sat",
  sun: "Sun",
};
const FULL: Record<PickupDay, string> = {
  mon: "Monday",
  tue: "Tuesday",
  wed: "Wednesday",
  thu: "Thursday",
  fri: "Friday",
  sat: "Saturday",
  sun: "Sunday",
};
const WEEKDAYS: PickupDay[] = ["mon", "tue", "wed", "thu", "fri"];
const WEEKEND: PickupDay[] = ["sat", "sun"];

// A day's times as the person is typing them.
type Times = {
  mode: "any" | "after" | "before" | "between";
  from: string;
  to: string;
};
const MODES: { id: Times["mode"]; label: string }[] = [
  { id: "any", label: "Any time" },
  { id: "after", label: "After" },
  { id: "before", label: "Before" },
  { id: "between", label: "Between" },
];
const ANY: Times = { mode: "any", from: "", to: "" };

function timesOf(rule: PickupDayRule): Times {
  const from = rule.from === null ? "" : pickupClock(rule.from);
  const to = rule.to === null ? "" : pickupClock(rule.to);
  if (from && to) return { mode: "between", from, to };
  if (from) return { mode: "after", from, to: "" };
  if (to) return { mode: "before", from: "", to };
  return ANY;
}
// Null when a time is missing, unreadable, or the wrong way round.
function ruleOf(times: Times): PickupDayRule | null {
  const from =
    times.mode === "after" || times.mode === "between"
      ? pickupMinutesFrom(times.from)
      : null;
  const to =
    times.mode === "before" || times.mode === "between"
      ? pickupMinutesFrom(times.to)
      : null;
  if ((times.mode === "after" || times.mode === "between") && from === null) {
    return null;
  }
  if ((times.mode === "before" || times.mode === "between") && to === null) {
    return null;
  }
  if (from !== null && to !== null && from >= to) return null;
  return { open: true, from, to };
}

function Chip({
  label,
  on,
  onPress,
  accessibilityLabel,
}: {
  label: string;
  on: boolean;
  onPress: () => void;
  accessibilityLabel?: string;
}) {
  return (
    <PressScale
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ selected: on }}
      onPress={onPress}
      style={[styles.chip, on && styles.chipOn]}
    >
      <Txt kind="strong" style={on ? shared.white : undefined}>
        {label}
      </Txt>
    </PressScale>
  );
}

function TimesEditor({
  times,
  onChange,
  label,
}: {
  times: Times;
  onChange: (next: Times) => void;
  label: string;
}) {
  const field = (which: "from" | "to", placeholder: string) => (
    <TextInput
      value={times[which]}
      onChangeText={(text) => onChange({ ...times, [which]: text })}
      placeholder={placeholder}
      placeholderTextColor={colors.text}
      accessibilityLabel={`${label}, ${which === "from" ? "from" : "until"} what time`}
      autoCapitalize="characters"
      autoCorrect={false}
      maxLength={8}
      style={[shared.input, shared.grow]}
    />
  );
  return (
    <View style={{ gap: 8 }}>
      <View style={styles.wrap}>
        {MODES.map((mode) => (
          <Chip
            key={mode.id}
            label={mode.label}
            accessibilityLabel={`${label}: ${mode.label}`}
            on={times.mode === mode.id}
            onPress={() => onChange({ ...times, mode: mode.id })}
          />
        ))}
      </View>
      {times.mode === "any" ? null : (
        <View style={shared.row}>
          {times.mode === "before" ? null : field("from", "2:00 PM")}
          {times.mode === "between" ? <Txt>to</Txt> : null}
          {times.mode === "after" ? null : field("to", "5:00 PM")}
        </View>
      )}
    </View>
  );
}

// Where a business says when it hands covered items over. The usual answers are one
// tap (any time, weekdays, weekends, after or before a time); each day can also
// have its own times. Saved as one rule per day of the week.
export function PickupEditor({
  pickup,
  onSave,
  onClear,
}: {
  pickup: Pickup | null;
  onSave: (next: Pickup) => Promise<boolean>;
  onClear: () => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [limited, setLimited] = useState(pickup !== null);
  const [days, setDays] = useState<PickupDay[]>(() =>
    pickup ? PICKUP_DAYS.filter((day) => pickup.days[day].open) : [...WEEKDAYS],
  );
  const [perDay, setPerDay] = useState(
    () => pickup !== null && pickupLines(pickup).length > 1,
  );
  const [times, setTimes] = useState<Record<PickupDay, Times>>(() => {
    const all = {} as Record<PickupDay, Times>;
    for (const day of PICKUP_DAYS) {
      all[day] = pickup?.days[day].open ? timesOf(pickup.days[day]) : ANY;
    }
    return all;
  });
  const [note, setNote] = useState(pickup?.note ?? "");
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const same = (list: PickupDay[]) =>
    list.length === days.length && list.every((day) => days.includes(day));
  const toggle = (day: PickupDay) =>
    setDays(
      days.includes(day)
        ? days.filter((other) => other !== day)
        : PICKUP_DAYS.filter((other) => other === day || days.includes(other)),
    );
  const first = days[0];
  // With one rule for every day, the first open day's times stand for all.
  const setAll = (next: Times) => {
    const all = { ...times };
    for (const day of PICKUP_DAYS) all[day] = next;
    setTimes(all);
  };

  const save = async () => {
    if (busy) return;
    setProblem(null);
    let done: boolean;
    setBusy(true);
    try {
      if (!limited) {
        done = await onClear();
      } else {
        if (days.length === 0) {
          return setProblem("Choose at least one day.");
        }
        const rules = {} as Pickup["days"];
        for (const day of PICKUP_DAYS) {
          if (!days.includes(day)) {
            rules[day] = { open: false, from: null, to: null };
            continue;
          }
          const rule = ruleOf(times[perDay ? day : (first as PickupDay)]);
          if (!rule) {
            return setProblem(
              `Check the times${perDay ? ` for ${FULL[day]}` : ""}. Write them like 2:00 PM, with the earlier one first.`,
            );
          }
          rules[day] = rule;
        }
        let timeZone = "";
        try {
          timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone ?? "";
        } catch {
          // Without it the times are shown but claims are not held to them.
        }
        done = await onSave({ days: rules, note: note.trim(), timeZone });
      }
      if (done) setOpen(false);
      else setProblem("That did not save. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={shared.card}>
      <View style={shared.row}>
        <View style={shared.grow}>
          <Txt kind="strong">When people can pick up</Txt>
          {pickupLines(pickup).map((line) => (
            <Txt key={line} kind="soft">
              {line}
            </Txt>
          ))}
          {pickup?.note ? <Txt kind="soft">{pickup.note}</Txt> : null}
        </View>
        <PressScale onPress={() => setOpen(!open)} style={shared.outline}>
          <Txt kind="strong">{open ? "Close" : "Change"}</Txt>
        </PressScale>
      </View>
      {open ? (
        <View style={{ gap: 12 }}>
          <View style={styles.wrap}>
            <Chip
              label="Any time we are open"
              on={!limited}
              onPress={() => setLimited(false)}
            />
            <Chip
              label="Certain days or times"
              on={limited}
              onPress={() => setLimited(true)}
            />
          </View>
          {limited ? (
            <>
              <Txt kind="soft">Which days?</Txt>
              <View style={styles.wrap}>
                <Chip
                  label="Every day"
                  on={days.length === 7}
                  onPress={() => setDays([...PICKUP_DAYS])}
                />
                <Chip
                  label="Weekdays"
                  on={same(WEEKDAYS)}
                  onPress={() => setDays([...WEEKDAYS])}
                />
                <Chip
                  label="Weekends"
                  on={same(WEEKEND)}
                  onPress={() => setDays([...WEEKEND])}
                />
              </View>
              <View style={styles.wrap}>
                {PICKUP_DAYS.map((day) => (
                  <Chip
                    key={day}
                    label={NAMES[day]}
                    accessibilityLabel={FULL[day]}
                    on={days.includes(day)}
                    onPress={() => toggle(day)}
                  />
                ))}
              </View>
              {perDay ? (
                days.map((day) => (
                  <View key={day} style={{ gap: 6 }}>
                    <Txt kind="strong">{FULL[day]}</Txt>
                    <TimesEditor
                      label={FULL[day]}
                      times={times[day]}
                      onChange={(next) => setTimes({ ...times, [day]: next })}
                    />
                  </View>
                ))
              ) : first ? (
                <>
                  <Txt kind="soft">What time on those days?</Txt>
                  <TimesEditor
                    label="Pickup time"
                    times={times[first]}
                    onChange={setAll}
                  />
                </>
              ) : null}
              {days.length > 1 ? (
                <PressScale
                  accessibilityRole="button"
                  onPress={() => {
                    // Start each day from the shared times, or go back to them.
                    if (first) setAll(times[first]);
                    setPerDay(!perDay);
                  }}
                  style={styles.link}
                >
                  <Txt kind="strong" style={{ color: colors.link }}>
                    {perDay
                      ? "Use the same times every day"
                      : "Set different times for each day"}
                  </Txt>
                </PressScale>
              ) : null}
              <TextInput
                value={note}
                onChangeText={setNote}
                placeholder="Anything else? Such as: ask at the counter"
                placeholderTextColor={colors.text}
                accessibilityLabel="Anything else people should know about picking up"
                maxLength={140}
                style={shared.input}
              />
            </>
          ) : null}
          {problem ? (
            <Txt style={shared.error} accessibilityLiveRegion="assertive">
              {problem}
            </Txt>
          ) : null}
          <PressScale
            disabled={busy}
            onPress={() => void save()}
            style={[shared.solid, busy && shared.off]}
          >
            <Txt kind="strong" style={shared.white}>
              Save pickup times
            </Txt>
          </PressScale>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: radius,
    borderWidth: 1.5,
    borderColor: colors.navy,
    alignItems: "center",
    justifyContent: "center",
  },
  chipOn: { backgroundColor: colors.navy },
  link: { minHeight: 44, justifyContent: "center", alignSelf: "flex-start" },
});
