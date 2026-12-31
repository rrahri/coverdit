import type { WantedPlace } from "@coverdit/shared";
import { PressScale, colors } from "@coverdit/ui";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { api } from "../lib/api";
import { useSession } from "../lib/session";
import { shared } from "../lib/styles";
import { Txt } from "./Txt";

// Businesses that are not on Coverdit yet. A signed-in neighbor can say they
// would cover something there; Coverdit tells the business how many have. Shows
// nothing at all when there are none, or when an admin has switched it off.
export function Wanted() {
  const { account } = useSession();
  const [places, setPlaces] = useState<WantedPlace[]>([]);
  const [failed, setFailed] = useState<string | null>(null);

  // Again when the person signs in or out, so "you asked" is theirs.
  // biome-ignore lint/correctness/useExhaustiveDependencies: account is the trigger
  useEffect(() => {
    api
      .wanted()
      .then((body) => setPlaces(body.places))
      .catch(() => setPlaces([]));
  }, [account?.id]);

  if (places.length === 0) return null;

  const toggle = async (place: WantedPlace) => {
    if (!account) return router.push("/welcome");
    setFailed(null);
    const asked = !place.mine;
    const change = (mine: boolean) =>
      setPlaces((all) =>
        all.map((row) =>
          row.id === place.id
            ? {
                ...row,
                mine,
                interested: Math.max(0, row.interested + (mine ? 1 : -1)),
              }
            : row,
        ),
      );
    // Shown at once, and put back if it did not go through.
    change(asked);
    try {
      await (asked ? api.want(place.id) : api.unwant(place.id));
    } catch {
      change(!asked);
      setFailed(place.id);
    }
  };

  return (
    <>
      <Txt kind="h2">Not on Coverdit yet</Txt>
      <Txt kind="soft">
        Would you cover something at one of these? Tell us, and we will let them
        know how many neighbors are asking.
      </Txt>
      {places.map((place) => (
        <View key={place.id} style={[shared.card, styles.place]}>
          <Txt kind="strong">{place.name}</Txt>
          {place.items ? <Txt kind="soft">{place.items}</Txt> : null}
          <Txt kind="soft">
            {place.interested === 0
              ? "Nobody has asked yet"
              : place.interested === 1
                ? place.mine
                  ? "You have asked"
                  : "1 neighbor has asked"
                : place.mine
                  ? `You and ${place.interested - 1} other${place.interested === 2 ? "" : "s"} have asked`
                  : `${place.interested} neighbors have asked`}
          </Txt>
          <PressScale
            accessibilityRole="button"
            accessibilityLabel={
              place.mine
                ? `Take back that you would cover something at ${place.name}`
                : `Say you would cover something at ${place.name}`
            }
            onPress={() => toggle(place)}
            style={[styles.button, place.mine && styles.asked]}
          >
            <Txt
              kind="strong"
              style={{ color: place.mine ? colors.navy : colors.white }}
            >
              {place.mine
                ? "You asked. Take it back"
                : "I'd cover something here"}
            </Txt>
          </PressScale>
          {failed === place.id ? (
            <Txt kind="soft">That did not save. Check your connection.</Txt>
          ) : null}
        </View>
      ))}
    </>
  );
}

const styles = StyleSheet.create({
  place: { gap: 6 },
  button: {
    marginTop: 6,
    backgroundColor: colors.navy,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: "center",
  },
  asked: {
    backgroundColor: colors.white,
    borderWidth: 1.5,
    borderColor: colors.navy,
  },
});
