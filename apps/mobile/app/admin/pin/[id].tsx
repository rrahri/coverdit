import { ButtonProgress, colors } from "@coverdit/ui";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import MapView, { type Region } from "react-native-maps";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Art } from "../../../components/Art";
import { WHOLE_COUNTRY } from "../../../components/PartnerMap";
import { Txt } from "../../../components/Txt";
import { Problem, TextLink } from "../../../components/admin/parts";
import { useAdmin } from "../../../lib/admin";
import { title } from "../../../lib/adminWords";
import { mapReady } from "../../../lib/places";

// Zoomed out further than this, the pin could be streets away from the door.
const CLOSE_ENOUGH = 0.02;

// The pin stays in the middle and the map moves under it, so a finger never covers the
// spot being picked.
export default function PinScreen() {
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { signups, loadSignups, call } = useAdmin();
  const signup = signups?.find((s) => s.id === id);
  const [region, setRegion] = useState<Region | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    if (!signups) void loadSignups();
  }, [signups, loadSignups]);

  const back = () => router.dismissTo(`/admin/signup/${id}`);
  if (!signup || !mapReady) {
    return (
      <View
        style={[styles.page, styles.panel, { paddingTop: insets.top + 12 }]}
      >
        <TextLink label="Back" onPress={back} />
        <Txt>
          {mapReady
            ? "Loading the map."
            : "Maps are not set up in this version of the app. Move the pin on the admin website instead."}
        </Txt>
      </View>
    );
  }

  const { latitude, longitude } = signup;
  const start: Region =
    latitude !== null && longitude !== null
      ? { latitude, longitude, latitudeDelta: 0.004, longitudeDelta: 0.004 }
      : WHOLE_COUNTRY;
  const close = region !== null && region.latitudeDelta <= CLOSE_ENOUGH;

  const save = async () => {
    if (!region || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      await call(null, `/signups/${signup.id}/map`, {
        method: "POST",
        body: { latitude: region.latitude, longitude: region.longitude },
      });
      await loadSignups();
      back();
    } catch {
      setProblem("The pin did not save. Try again.");
      setBusy(false);
    }
  };

  return (
    <View style={styles.page}>
      <View style={[styles.panel, { paddingTop: insets.top + 12 }]}>
        <TextLink label="Back" onPress={back} />
        <Txt kind="h2">{title(signup)}</Txt>
        <Txt kind="soft">
          {signup.address}, {signup.city}, {signup.state}
        </Txt>
      </View>
      <View style={styles.map}>
        <MapView
          style={StyleSheet.absoluteFill}
          initialRegion={start}
          pitchEnabled={false}
          rotateEnabled={false}
          onRegionChangeComplete={setRegion}
        />
        <View style={styles.middle} pointerEvents="none">
          <View style={styles.pin}>
            <Art name="shop" size={30} />
          </View>
          <View style={styles.stem} />
        </View>
      </View>
      <View style={[styles.panel, { paddingBottom: insets.bottom + 16 }]}>
        <Txt kind="soft">
          {close
            ? "Move the map until the point of the pin is on the front door."
            : "Zoom in on the street first."}
        </Txt>
        <Problem>{problem}</Problem>
        <ButtonProgress
          state={busy ? "busy" : "idle"}
          disabled={!close && !busy}
          onPress={() => void save()}
          label="Save pin"
          busyLabel="Saving"
          doneLabel="Saved"
        >
          <Txt kind="strong" style={{ color: colors.white }}>
            Save pin
          </Txt>
        </ButtonProgress>
      </View>
    </View>
  );
}

const PIN = 48;
const STEM = 14;
const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.white },
  panel: { paddingHorizontal: 22, paddingVertical: 12, gap: 8 },
  map: { flex: 1, overflow: "hidden" },
  // Sits so the foot of the stem is exactly the middle of the map.
  middle: {
    position: "absolute",
    top: "50%",
    left: "50%",
    width: PIN,
    marginLeft: -PIN / 2,
    marginTop: -(PIN + STEM),
    alignItems: "center",
  },
  pin: {
    width: PIN,
    height: PIN,
    borderRadius: 12,
    borderWidth: 2.5,
    borderColor: colors.navy,
    backgroundColor: colors.white,
    alignItems: "center",
    justifyContent: "center",
  },
  stem: { width: 3, height: STEM, backgroundColor: colors.navy },
});
