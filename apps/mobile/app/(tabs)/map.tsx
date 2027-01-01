import type { Merchant } from "@coverdit/shared";
import {
  PressScale,
  RiseIn,
  SkeletonHandoff,
  TapPillGlide,
  colors,
  radius,
} from "@coverdit/ui";
import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import * as Location from "expo-location";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  FlatList,
  Image,
  Linking,
  Platform,
  StyleSheet,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Art } from "../../components/Art";
import { PartnerMap } from "../../components/PartnerMap";
import { Txt } from "../../components/Txt";
import { api, mediaUrl } from "../../lib/api";
import { useConfig } from "../../lib/config";
import {
  type Point,
  categoryArt,
  milesBetween,
  openDirections,
} from "../../lib/places";
import { useSession } from "../../lib/session";

// Google Maps on Android shows an empty grey box without a key, so offer only the list.
const HAS_MAP =
  Platform.OS === "ios" || Boolean(Constants.expoConfig?.extra?.androidMaps);
const VIEWS = [
  { value: "list", label: "List" },
  { value: "map", label: "Map" },
] as const;
type PlacesView = (typeof VIEWS)[number]["value"];
// Where a signed-in person's own choice of view is kept, on this phone.
const viewKey = (userId: string) => `places-view:${userId}`;

// A place's own logo, or the drawing for its kind of business when it has
// none or the picture will not load.
function PlacePicture({ place }: { place: Merchant }) {
  const [broken, setBroken] = useState(false);
  if (!place.logoUrl || broken) {
    return <Art name={categoryArt(place)} size={52} />;
  }
  return (
    <View style={styles.logo}>
      <Image
        source={{ uri: mediaUrl(place.logoUrl) }}
        style={styles.logoPicture}
        resizeMode="contain"
        onError={() => setBroken(true)}
        accessibilityIgnoresInvertColors
      />
    </View>
  );
}

function PlaceCard({ place, from }: { place: Merchant; from: Point | null }) {
  return (
    <View style={styles.card}>
      <PressScale
        accessibilityLabel={`${place.name}. See what is covered`}
        accessibilityHint="Opens this place's wall"
        onPress={() => router.push(`/wall/${place.id}`)}
        style={styles.open}
      >
        <PlacePicture place={place} />
        <View style={styles.grow}>
          <Txt kind="strong">{place.name}</Txt>
          <Txt kind="soft">
            {place.address}, {place.city}
            {from ? `. ${milesBetween(from, place).toFixed(1)} miles` : ""}
          </Txt>
          <Txt kind="soft" style={styles.waiting}>
            {place.available
              ? `${place.available} waiting on the wall ›`
              : "See What's Covered ›"}
          </Txt>
        </View>
      </PressScale>
      <PressScale
        accessibilityLabel={`Directions to ${place.name}`}
        onPress={() => void openDirections(place).catch(() => {})}
        style={styles.go}
      >
        <Txt style={styles.goText}>Go</Txt>
      </PressScale>
    </View>
  );
}

export default function Places() {
  const insets = useSafeAreaInsets();
  const [places, setPlaces] = useState<Merchant[]>([]);
  const [state, setState] = useState<"loading" | "ok" | "failed">("loading");
  const { account } = useSession();
  const userId = account?.id ?? null;
  const opensAs = useConfig().config.settings.wall.placesView;
  // What the person picked while this screen is open; null until they do.
  const [picked, setPicked] = useState<PlacesView | null>(null);
  // What a signed-in person picked before, read back from the phone.
  const [kept, setKept] = useState<PlacesView | null>(null);
  useEffect(() => {
    setPicked(null);
    setKept(null);
    if (!userId) return;
    let current = true;
    AsyncStorage.getItem(viewKey(userId))
      .then((value) => {
        if (current && (value === "list" || value === "map")) setKept(value);
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [userId]);
  const view: PlacesView = HAS_MAP ? (picked ?? kept ?? opensAs) : "list";
  const setView = (next: PlacesView) => {
    setPicked(next);
    // Only someone signed in is remembered; anyone else starts fresh.
    if (userId)
      void AsyncStorage.setItem(viewKey(userId), next).catch(() => {});
  };
  const [selected, setSelected] = useState<Merchant | null>(null);
  const [near, setNear] = useState<Point | null>(null);
  const [notice, setNotice] = useState<"denied" | "failed" | null>(null);

  const [refreshing, setRefreshing] = useState(false);
  const loaded = useRef(false);
  const load = useCallback(() => {
    // Once there is a list, a refresh keeps it on screen and swaps it quietly.
    if (!loaded.current) setState("loading");
    return api
      .merchants()
      .then(({ merchants }) => {
        loaded.current = true;
        setPlaces(merchants);
        setSelected((was) => merchants.find((m) => m.id === was?.id) ?? null);
        setState("ok");
      })
      .catch(() => {
        if (!loaded.current) setState("failed");
      });
  }, []);
  // Every time the tab is opened, so a place an admin just approved, hid or
  // deleted is right without restarting the app.
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );
  // Pulling the list down asks again, and the spinner stays until the answer is in.
  const refresh = () => {
    setRefreshing(true);
    void load().finally(() => setRefreshing(false));
  };

  // Asked for only when the person taps the button, and never sent anywhere.
  const findMe = async () => {
    setNotice(null);
    try {
      const { granted } = await Location.requestForegroundPermissionsAsync();
      if (!granted) return setNotice("denied");
      const { coords } = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      setNear({ latitude: coords.latitude, longitude: coords.longitude });
    } catch {
      setNotice("failed");
    }
  };

  const sorted = useMemo(
    () =>
      near
        ? [...places].sort(
            (a, b) => milesBetween(near, a) - milesBetween(near, b),
          )
        : places,
    [places, near],
  );

  return (
    <View style={styles.page}>
      <View style={[styles.head, { paddingTop: insets.top + 16 }]}>
        <Txt kind="h1">Places near you</Txt>
        <View style={styles.tools}>
          <PressScale onPress={findMe} style={styles.near}>
            <Art name="here" size={28} />
            <Txt kind="strong">Near me</Txt>
          </PressScale>
          {HAS_MAP ? (
            <TapPillGlide
              label="Show places as"
              options={VIEWS}
              value={view}
              onChange={setView}
              height={44}
              style={styles.switcher}
              pillStyle={styles.pill}
              renderOption={(option, on) => (
                <Txt kind="strong" style={on && { color: colors.white }}>
                  {option.label}
                </Txt>
              )}
            />
          ) : null}
        </View>
        {notice === "denied" ? (
          <Txt kind="soft">
            Location is off for Coverdit.{" "}
            <Txt
              style={styles.link}
              accessibilityRole="link"
              onPress={() => void Linking.openSettings()}
            >
              Turn it on in Settings
            </Txt>
          </Txt>
        ) : notice === "failed" ? (
          <Txt kind="soft">We couldn't find where you are. Try again.</Txt>
        ) : null}
      </View>

      {state === "failed" ? (
        <View style={styles.message}>
          <Txt>We couldn't load the places. Check your connection.</Txt>
          <PressScale onPress={() => void load()} style={styles.near}>
            <Txt kind="strong">Try again</Txt>
          </PressScale>
        </View>
      ) : view === "map" ? (
        <View style={styles.grow}>
          <PartnerMap
            places={places}
            selected={selected}
            onSelect={setSelected}
            near={near}
          />
          {selected ? (
            <RiseIn key={selected.id} style={styles.over}>
              <PlaceCard place={selected} from={near} />
            </RiseIn>
          ) : state === "ok" && places.length === 0 ? (
            <View style={[styles.over, styles.card]}>
              <Txt style={styles.grow}>
                No places yet. New partners appear here as they join.
              </Txt>
            </View>
          ) : null}
        </View>
      ) : (
        <FlatList
          data={state === "loading" ? [] : sorted}
          keyExtractor={(place) => place.id}
          contentContainerStyle={styles.list}
          refreshing={refreshing}
          onRefresh={refresh}
          renderItem={({ item, index }) => (
            <RiseIn order={index}>
              <PlaceCard place={item} from={near} />
            </RiseIn>
          )}
          ListEmptyComponent={
            <SkeletonHandoff
              loading={state === "loading"}
              rows={4}
              rowHeight={86}
            >
              <Txt>No places yet. New partners appear here as they join.</Txt>
            </SkeletonHandoff>
          }
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.white },
  head: { paddingHorizontal: 22, paddingBottom: 14, gap: 12 },
  tools: { flexDirection: "row", gap: 12, justifyContent: "space-between" },
  near: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: 8,
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: radius,
    backgroundColor: colors.mist,
  },
  switcher: {
    width: 150,
    backgroundColor: colors.mist,
    borderRadius: radius,
  },
  pill: { backgroundColor: colors.navy, borderRadius: radius },
  link: { color: colors.link, textDecorationLine: "underline" },
  message: { padding: 22, gap: 14 },
  grow: { flex: 1 },
  logo: {
    width: 52,
    height: 52,
    borderRadius: 10,
    backgroundColor: colors.white,
    overflow: "hidden",
  },
  logoPicture: { width: "100%", height: "100%" },
  open: { flex: 1, flexDirection: "row", alignItems: "center", gap: 14 },
  waiting: { color: colors.link, fontFamily: "Bold" },
  list: { paddingHorizontal: 22, paddingBottom: 24, gap: 12 },
  over: { position: "absolute", left: 14, right: 14, bottom: 14 },
  card: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    minHeight: 86,
    padding: 14,
    borderRadius: radius,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
  },
  go: {
    minWidth: 52,
    minHeight: 48,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.navy,
  },
  goText: { color: colors.white, fontFamily: "Bold" },
});
