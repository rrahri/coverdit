import { type HopedItem, interestText } from "@coverdit/shared";
import { PressScale } from "@coverdit/ui";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { api } from "../lib/api";
import { shared } from "../lib/styles";
import { ItemMedia } from "./ItemMedia";
import { Txt } from "./Txt";

// Items on a wall that the business has not priced yet. Nobody can cover or
// claim one; a signed-in neighbor can say they would cover it, which moves no
// money and is what the business is told when it is asked for a price.
export function Hoped({
  items,
  signedIn,
}: { items: HopedItem[]; signedIn: boolean }) {
  const [list, setList] = useState(items);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState(false);
  useEffect(() => setList(items), [items]);
  if (list.length === 0) return null;

  const toggle = async (item: HopedItem) => {
    if (!signedIn) return router.push("/welcome");
    setProblem(false);
    setBusy(item.id);
    try {
      const now = await (item.mine
        ? api.unwantItem(item.id)
        : api.wantItem(item.id));
      setList((all) =>
        all.map((one) => (one.id === item.id ? { ...one, ...now } : one)),
      );
    } catch {
      setProblem(true);
    } finally {
      setBusy(null);
    }
  };

  return (
    <View style={{ gap: 12 }}>
      <Txt kind="h2">Not on the wall yet</Txt>
      <Txt kind="soft">
        This place has not set a price for these yet. Say you would cover one
        and we will let the business know neighbors are asking. No money is
        taken.
      </Txt>
      {list.map((item) => (
        <View key={item.id} style={[shared.card, { gap: 10 }]}>
          <ItemMedia media={item.media} name={item.name} />
          <View>
            <Txt kind="strong">{item.name}</Txt>
            {item.description ? (
              <Txt kind="soft">{item.description}</Txt>
            ) : null}
            <Txt kind="soft">
              {item.interested > 0
                ? interestText(item.interested)
                : "No price yet"}
            </Txt>
          </View>
          <PressScale
            disabled={busy === item.id}
            accessibilityRole="button"
            accessibilityState={{ selected: item.mine }}
            onPress={() => void toggle(item)}
            style={[
              item.mine ? shared.outline : shared.solid,
              busy === item.id && shared.off,
            ]}
          >
            <Txt kind="strong" style={item.mine ? undefined : shared.white}>
              {!signedIn
                ? "Sign in to say you'd cover this"
                : item.mine
                  ? "You asked. Take it back"
                  : "I'd cover this"}
            </Txt>
          </PressScale>
        </View>
      ))}
      {problem ? (
        <Txt style={shared.error}>That did not save. Please try again.</Txt>
      ) : null}
    </View>
  );
}
