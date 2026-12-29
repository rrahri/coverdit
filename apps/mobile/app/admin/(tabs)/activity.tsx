import { type AuditEntry, AuditResponseSchema } from "@coverdit/shared";
import { SkeletonHandoff, colors } from "@coverdit/ui";
import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { FlatList, RefreshControl, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Txt } from "../../../components/Txt";
import { AdminHeader, OutlineButton } from "../../../components/admin/parts";
import { useAdmin } from "../../../lib/admin";
import { ACTIONS, when } from "../../../lib/adminWords";

// The last 100 things admins did.
export default function Activity() {
  const insets = useSafeAreaInsets();
  const { call } = useAdmin();
  const [entries, setEntries] = useState<AuditEntry[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [pulling, setPulling] = useState(false);

  const load = useCallback(async () => {
    try {
      setEntries((await call(AuditResponseSchema, "/audit")).entries);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [call]);
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  return (
    <FlatList
      data={entries ?? []}
      keyExtractor={(entry) => entry.id}
      style={styles.page}
      contentContainerStyle={[styles.content, { paddingTop: insets.top + 12 }]}
      refreshControl={
        <RefreshControl
          refreshing={pulling}
          tintColor={colors.navy}
          progressViewOffset={insets.top}
          onRefresh={() => {
            setPulling(true);
            void load().finally(() => setPulling(false));
          }}
        />
      }
      ListHeaderComponent={
        <View style={styles.head}>
          <AdminHeader title="Activity" />
          {failed && entries ? (
            <Txt kind="soft">
              We couldn't refresh this. Pull down to try again.
            </Txt>
          ) : null}
        </View>
      }
      renderItem={({ item }) => (
        <View style={styles.row}>
          <Txt>
            <Txt kind="strong">{item.adminEmail}</Txt>{" "}
            {ACTIONS[item.action] ?? item.action}
            {item.detail ? ` ${item.detail}` : ""}
          </Txt>
          <Txt kind="soft">{when(item.createdAt)}</Txt>
        </View>
      )}
      ListEmptyComponent={
        entries ? (
          <Txt kind="soft">Nothing here yet.</Txt>
        ) : failed ? (
          <View style={styles.head}>
            <Txt>We couldn't load the activity. Check your connection.</Txt>
            <OutlineButton label="Try again" onPress={() => void load()} />
          </View>
        ) : (
          <SkeletonHandoff loading rows={6} rowHeight={64}>
            {null}
          </SkeletonHandoff>
        )
      }
    />
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.white },
  content: {
    width: "100%",
    maxWidth: 560,
    alignSelf: "center",
    paddingHorizontal: 22,
    paddingBottom: 32,
  },
  head: { gap: 14, paddingBottom: 8 },
  row: {
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
});
