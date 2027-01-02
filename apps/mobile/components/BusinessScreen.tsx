import type { ManagedWall } from "@coverdit/shared";
import { PressScale, SkeletonHandoff, colors } from "@coverdit/ui";
import { router, useFocusEffect } from "expo-router";
import { type ReactNode, useCallback } from "react";
import { View } from "react-native";
import { useBusiness } from "../lib/business";
import { shared } from "../lib/styles";
import { Screen } from "./Screen";
import { Txt } from "./Txt";

// The frame every business tab shares: the title, a way to pick between
// businesses for someone who works at more than one, and what to show while the
// list loads or when this person has no open wall yet.
export function BusinessScreen({
  title,
  form = false,
  bare = false,
  empty,
  children,
}: {
  title: string;
  form?: boolean;
  // Leaves out the title and the business's name, for a tab that shows its
  // own slim header and wants the room.
  bare?: boolean;
  // Shown instead of the tab's content when there is no wall to work on yet.
  empty?: ReactNode;
  children: (wall: ManagedWall, reload: () => Promise<void>) => ReactNode;
}) {
  const { walls, wall, failed, choose, reload } = useBusiness();
  useFocusEffect(
    useCallback(() => {
      void reload();
    }, [reload]),
  );
  return (
    <Screen form={form}>
      {bare ? null : <Txt kind="h1">{title}</Txt>}
      {failed && !walls ? (
        <Txt>We couldn't load your business. Check your connection.</Txt>
      ) : (
        <SkeletonHandoff loading={walls === null} rows={3} rowHeight={90}>
          {walls && walls.length > 1 ? (
            <View
              style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}
              accessibilityRole="radiogroup"
              accessibilityLabel="Which business"
            >
              {walls.map((each) => {
                const on = each.id === wall?.id;
                return (
                  <PressScale
                    key={each.id}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: on }}
                    onPress={() => choose(each.id)}
                    style={[
                      shared.outline,
                      on && { backgroundColor: colors.navy },
                    ]}
                  >
                    <Txt kind="strong" style={on ? shared.white : undefined}>
                      {each.name}
                    </Txt>
                  </PressScale>
                );
              })}
            </View>
          ) : wall && !bare ? (
            <Txt kind="h2">{wall.name}</Txt>
          ) : null}
          {wall
            ? children(wall, reload)
            : (empty ?? (
                <Txt kind="soft">
                  This opens once your business has a wall. See the Today tab.
                </Txt>
              ))}
        </SkeletonHandoff>
      )}
    </Screen>
  );
}

// For someone signed in on the business side with nothing there: the account is
// not linked to a business, or it was taken off one.
export function NoBusiness() {
  return (
    <View style={{ gap: 14 }}>
      <Txt>
        This account is not linked to a business yet. Sign yours up here and it
        is linked to this account.
      </Txt>
      <PressScale
        onPress={() => router.push("/business")}
        accessibilityRole="link"
        style={shared.solid}
      >
        <Txt kind="strong" style={shared.white}>
          Sign up your business
        </Txt>
      </PressScale>
    </View>
  );
}
