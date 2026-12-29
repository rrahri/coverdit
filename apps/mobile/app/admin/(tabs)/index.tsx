import type { AdminSignup } from "@coverdit/shared";
import { PressScale, SkeletonHandoff, colors, radius } from "@coverdit/ui";
import { router, useFocusEffect } from "expo-router";
import { memo, useCallback, useMemo, useState } from "react";
import {
  FlatList,
  RefreshControl,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Txt } from "../../../components/Txt";
import { Logo } from "../../../components/admin/Logo";
import {
  AdminHeader,
  OutlineButton,
  Tag,
} from "../../../components/admin/parts";
import { useAdmin } from "../../../lib/admin";
import {
  FILTERS,
  type Filter,
  KIND,
  isOrg,
  statusTags,
  title,
  when,
} from "../../../lib/adminWords";

const matches = (s: AdminSignup, words: string) =>
  [s.organizationName, s.name, s.email, s.phone, s.city, s.postalCode]
    .filter(Boolean)
    .join(" ")
    .toLowerCase()
    .includes(words);

const Row = memo(function Row({ signup }: { signup: AdminSignup }) {
  return (
    <PressScale
      onPress={() => router.push(`/admin/signup/${signup.id}`)}
      to={0.985}
      style={styles.row}
    >
      <Logo signup={signup} size={56} />
      <View style={styles.grow}>
        <Txt kind="strong">{title(signup)}</Txt>
        <Txt kind="soft">
          {isOrg(signup)
            ? [signup.city, signup.state].filter(Boolean).join(", ") ||
              signup.email
            : KIND[signup.kind]}
        </Txt>
        <Txt kind="soft">{when(signup.createdAt)}</Txt>
        <View style={styles.tags}>
          {statusTags(signup).map((tag) => (
            <Tag key={tag.text} {...tag} />
          ))}
        </View>
      </View>
    </PressScale>
  );
});

export default function Signups() {
  const insets = useSafeAreaInsets();
  const { signups, signupsFailed, loadSignups } = useAdmin();
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const [pulling, setPulling] = useState(false);

  useFocusEffect(
    useCallback(() => {
      void loadSignups();
    }, [loadSignups]),
  );

  const shown = useMemo(() => {
    const test = FILTERS.find((f) => f.value === filter)?.test ?? (() => true);
    const words = search.trim().toLowerCase();
    return (signups ?? []).filter((s) => test(s) && matches(s, words));
  }, [signups, filter, search]);

  return (
    <FlatList
      data={shown}
      keyExtractor={(s) => s.id}
      renderItem={({ item }) => <Row signup={item} />}
      style={styles.page}
      contentContainerStyle={[styles.content, { paddingTop: insets.top + 12 }]}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      refreshControl={
        <RefreshControl
          refreshing={pulling}
          tintColor={colors.navy}
          progressViewOffset={insets.top}
          onRefresh={() => {
            setPulling(true);
            void loadSignups().finally(() => setPulling(false));
          }}
        />
      }
      ListHeaderComponent={
        <View style={styles.head}>
          <AdminHeader title="Sign-ups" />
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder="Search by name, email, phone or city"
            placeholderTextColor={colors.text}
            accessibilityLabel="Search sign-ups"
            autoCapitalize="none"
            autoCorrect={false}
            clearButtonMode="while-editing"
            returnKeyType="search"
            style={styles.search}
          />
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            style={styles.bleed}
            contentContainerStyle={styles.chips}
          >
            {FILTERS.map((option) => {
              const on = option.value === filter;
              const count = signups?.filter(option.test).length;
              return (
                <PressScale
                  key={option.value}
                  onPress={() => setFilter(option.value)}
                  accessibilityState={{ selected: on }}
                  style={[styles.chip, on && styles.chipOn]}
                >
                  <Txt style={[styles.chipText, on && styles.onText]}>
                    {option.label}
                    {count === undefined ? "" : ` ${count}`}
                  </Txt>
                </PressScale>
              );
            })}
          </ScrollView>
          {signupsFailed && signups ? (
            <Txt kind="soft">
              We couldn't refresh the list. Pull down to try again.
            </Txt>
          ) : null}
        </View>
      }
      ListEmptyComponent={
        signups ? (
          <Txt kind="soft">
            {signups.length ? "Nothing matches." : "Nobody has signed up yet."}
          </Txt>
        ) : signupsFailed ? (
          <View style={styles.head}>
            <Txt>We couldn't load the sign-ups. Check your connection.</Txt>
            <OutlineButton
              label="Try again"
              onPress={() => void loadSignups()}
            />
          </View>
        ) : (
          <SkeletonHandoff loading rows={5} rowHeight={96}>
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
  search: {
    minHeight: 50,
    borderWidth: 1.5,
    borderColor: colors.field,
    borderRadius: radius,
    paddingHorizontal: 16,
    fontFamily: "Regular",
    fontSize: 17,
    color: colors.navy,
  },
  // Chips scroll to the edge of the screen.
  bleed: { marginHorizontal: -22, flexGrow: 0 },
  chips: { paddingHorizontal: 22, gap: 8 },
  chip: {
    minHeight: 44,
    borderRadius: 22,
    borderWidth: 1.5,
    borderColor: colors.line,
    paddingHorizontal: 16,
    justifyContent: "center",
  },
  chipOn: { backgroundColor: colors.navy, borderColor: colors.navy },
  chipText: { fontFamily: "Bold", fontSize: 15, lineHeight: 21 },
  onText: { color: colors.white },
  row: {
    flexDirection: "row",
    gap: 14,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  grow: { flex: 1 },
  tags: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 6 },
});
