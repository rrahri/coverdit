import type { Merchant } from "@coverdit/shared";
import { colors } from "@coverdit/ui";
import { useEffect, useRef } from "react";
import { StyleSheet, View } from "react-native";
import MapView, { Marker, type Region } from "react-native-maps";
import { categoryArt } from "../lib/places";
import { Art } from "./Art";

export const WHOLE_COUNTRY: Region = {
  latitude: 38.5,
  longitude: -96,
  latitudeDelta: 40,
  longitudeDelta: 50,
};

// Apple Maps on iPhone, which needs no key; Google Maps on Android, which does.
// Leaving `provider` out is what picks Apple Maps.
export function PartnerMap({
  places,
  selected,
  onSelect,
  near,
}: {
  places: Merchant[];
  selected: Merchant | null;
  onSelect: (place: Merchant | null) => void;
  near: { latitude: number; longitude: number } | null;
}) {
  const map = useRef<MapView>(null);
  useEffect(() => {
    if (near) {
      map.current?.animateToRegion(
        { ...near, latitudeDelta: 0.12, longitudeDelta: 0.12 },
        450,
      );
    } else if (places.length) {
      map.current?.fitToCoordinates(places, {
        edgePadding: { top: 90, right: 60, bottom: 90, left: 60 },
        animated: true,
      });
    }
  }, [near, places]);
  return (
    <MapView
      ref={map}
      style={StyleSheet.absoluteFill}
      initialRegion={WHOLE_COUNTRY}
      showsUserLocation={near !== null}
      showsPointsOfInterests={false}
      onPress={(event) => {
        // On iOS a press on a pin also reaches the map.
        if (event.nativeEvent.action !== "marker-press") onSelect(null);
      }}
    >
      {places.map((place) => (
        <Marker
          key={place.id}
          coordinate={place}
          title={place.name}
          tracksViewChanges={false}
          anchor={{ x: 0.5, y: 0.5 }}
          zIndex={selected?.id === place.id ? 1 : 0}
          onPress={() => onSelect(place)}
        >
          <View style={styles.pin}>
            <Art name={categoryArt(place)} size={28} />
          </View>
        </Marker>
      ))}
    </MapView>
  );
}

const styles = StyleSheet.create({
  pin: {
    width: 44,
    height: 44,
    borderRadius: 12,
    borderWidth: 2.5,
    borderColor: colors.navy,
    backgroundColor: colors.white,
    alignItems: "center",
    justifyContent: "center",
  },
});
