import type { Merchant } from "@coverdit/shared";
import { colors } from "@coverdit/ui";
import { useEffect, useRef, useState } from "react";
import { Image, StyleSheet, View } from "react-native";
import MapView, { Marker, type Region } from "react-native-maps";
import { mediaUrl } from "../lib/api";
import { categoryArt } from "../lib/places";
import { Art } from "./Art";

const WHOLE_COUNTRY: Region = {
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
        <PlaceMarker
          key={place.id}
          place={place}
          front={selected?.id === place.id}
          onPress={() => onSelect(place)}
        />
      ))}
    </MapView>
  );
}

// A round badge: the place's logo when it sent one, and the drawing for its kind
// of place when it did not or the picture will not load. A pin is redrawn only
// until its logo has arrived, which keeps a map of many pins smooth.
function PlaceMarker({
  place,
  front,
  onPress,
}: {
  place: Merchant;
  front: boolean;
  onPress: () => void;
}) {
  const [logo, setLogo] = useState<"loading" | "shown" | "none">(
    place.logoUrl ? "loading" : "none",
  );
  return (
    <Marker
      coordinate={place}
      title={place.name}
      tracksViewChanges={logo === "loading"}
      anchor={{ x: 0.5, y: 0.5 }}
      zIndex={front ? 1 : 0}
      onPress={onPress}
    >
      <View style={styles.pin}>
        {place.logoUrl && logo !== "none" ? (
          <Image
            source={{ uri: mediaUrl(place.logoUrl) }}
            style={styles.logo}
            resizeMode="contain"
            onLoad={() => setLogo("shown")}
            onError={() => setLogo("none")}
          />
        ) : (
          <Art name={categoryArt(place)} size={26} />
        )}
      </View>
    </Marker>
  );
}

const styles = StyleSheet.create({
  logo: { width: "100%", height: "100%" },
  pin: {
    width: 44,
    height: 44,
    borderRadius: 22,
    overflow: "hidden",
    borderWidth: 2.5,
    borderColor: colors.navy,
    backgroundColor: colors.white,
    alignItems: "center",
    justifyContent: "center",
  },
});
