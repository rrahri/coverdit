import { type FeedEntry, coverdIt, feedLine } from "@coverdit/shared";
import { PressScale, colors, radius } from "@coverdit/ui";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { api } from "../lib/api";
import { useConfig } from "../lib/config";
import { useSession } from "../lib/session";
import { Txt } from "./Txt";

// How many of the latest the home screen shows before "Show more".
const FIRST = 6;

// Who covered what, and where, newest first, with the cities to filter by. A
// giver is named only when they chose that on their You page; nobody's amount
// is ever shown. Shows nothing when an admin has switched the feed off, or
// keeps it for people who are signed in and this person is not.
export function Feed() {
  const { wall } = useConfig().config.settings;
  const { account } = useSession();
  const [areas, setAreas] = useState<string[]>([]);
  const [entries, setEntries] = useState<FeedEntry[] | null>(null);
  const [area, setArea] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const allowed =
    wall.feedEnabled && (wall.feedAudience === "public" || Boolean(account));

  useFocusEffect(
    useCallback(() => {
      if (!allowed) return;
      let current = true;
      api
        .feed(area)
        .then((body) => {
          if (!current) return;
          setAreas(body.areas);
          setEntries(body.entries);
        })
        // Offline: the feed simply stays as it was.
        .catch(() => {});
      return () => {
        current = false;
      };
    }, [allowed, area]),
  );

  if (!allowed || !entries || (entries.length === 0 && !area)) return null;
  const shown = all ? entries : entries.slice(0, FIRST);
  const chip = (label: string, value: string | null) => (
    <PressScale
      key={label}
      accessibilityRole="button"
      accessibilityState={{ selected: area === value }}
      onPress={() => {
        setAll(false);
        setArea(value);
      }}
      style={[styles.chip, area === value && styles.chipOn]}
    >
      <Txt kind="strong" style={area === value && { color: colors.white }}>
        {label}
      </Txt>
    </PressScale>
  );
  return (
    <View style={styles.card}>
      <Txt kind="h2">{coverdIt(area ? area.split(",")[0] : "Neighbors")}</Txt>
      {areas.length > 1 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chips}
        >
          {chip("Everywhere", null)}
          {areas.map((one) => chip(one, one))}
        </ScrollView>
      ) : null}
      {shown.length === 0 ? (
        <Txt kind="soft">Nothing here yet.</Txt>
      ) : (
        shown.map((entry) => (
          <PressScale
            key={entry.id}
            accessible
            accessibilityRole={entry.placeId ? "link" : "text"}
            disabled={!entry.placeId}
            onPress={() =>
              entry.placeId ? router.push(`/wall/${entry.placeId}`) : undefined
            }
            style={styles.row}
          >
            <View style={[styles.avatar, !entry.name && styles.avatarPlain]}>
              <Txt kind="strong" style={{ color: colors.white }}>
                {entry.initials ?? "♥"}
              </Txt>
            </View>
            <View style={styles.grow}>
              <Txt kind="strong">{coverdIt(entry.name)}</Txt>
              <Txt kind="soft">{feedLine(entry)}</Txt>
              <Txt kind="soft">{new Date(entry.at).toLocaleDateString()}</Txt>
            </View>
          </PressScale>
        ))
      )}
      {!all && entries.length > FIRST ? (
        <PressScale
          accessibilityRole="button"
          onPress={() => setAll(true)}
          style={styles.more}
        >
          <Txt kind="strong" style={{ color: colors.link }}>
            Show more ›
          </Txt>
        </PressScale>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: 8,
    padding: 16,
    borderRadius: radius,
    borderWidth: 1.5,
    borderColor: colors.line,
    backgroundColor: colors.white,
  },
  chips: { gap: 8, paddingVertical: 4 },
  chip: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 22,
    borderWidth: 1.5,
    borderColor: colors.navy,
    alignItems: "center",
    justifyContent: "center",
  },
  chipOn: { backgroundColor: colors.navy },
  row: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 64 },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.navy,
  },
  avatarPlain: { backgroundColor: colors.teal },
  grow: { flex: 1 },
  more: { minHeight: 44, justifyContent: "center", alignSelf: "flex-start" },
});
