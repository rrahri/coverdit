import { HoldToConfirm, PressScale, colors } from "@coverdit/ui";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";
import { Checklist, Logo, StoreNumber } from "../../components/BusinessParts";
import { NotificationsCard } from "../../components/NotificationsCard";
import { Screen } from "../../components/Screen";
import { TeamCard } from "../../components/TeamCard";
import { Txt } from "../../components/Txt";
import { useBusiness } from "../../lib/business";
import { useConfig } from "../../lib/config";
import { useSession } from "../../lib/session";
import { shared } from "../../lib/styles";

const ROLE = {
  admin: "Admin: you run this business on Coverdit.",
  employee: "Employee: you hand over tickets and see the pickup times.",
} as const;

// The signed-in person on the business side: who they are here, what sets the
// business up (its logo, first steps and store number), their team if they run
// it, notifications, and signing out.
export default function Profile() {
  const { account, signOut, deleteAccount, refresh } = useSession();
  const { wall, walls, reload } = useBusiness();
  const { businessOnlyWhenSignedIn } = useConfig().config.settings.business;
  const [problem, setProblem] = useState<string | null>(null);
  // Each visit: a role can change while the app is open.
  useFocusEffect(
    useCallback(() => {
      void reload();
      void refresh();
    }, [reload, refresh]),
  );
  if (!account) return null;
  return (
    <Screen form>
      <Txt kind="h1">{account.name ?? "You"}</Txt>
      <Txt kind="soft">{account.email}</Txt>
      {wall ? (
        <View style={shared.card}>
          <Txt kind="strong">{wall.name}</Txt>
          <Txt>{ROLE[wall.role]}</Txt>
          {walls && walls.length > 1 ? (
            <Txt kind="soft">
              You work at {walls.length} businesses. Pick between them at the
              top of the other tabs.
            </Txt>
          ) : null}
        </View>
      ) : null}

      {wall ? (
        <Logo
          id={wall.id}
          name={wall.name}
          logoUrl={wall.logoUrl}
          reload={reload}
          canChange={wall.can.logo}
        />
      ) : null}
      {wall?.can.items ? <Checklist wall={wall} /> : null}
      {wall?.can.logo &&
      (wall.kind === "many_locations" || wall.storeNumber) ? (
        <StoreNumber key={wall.id} wall={wall} reload={reload} />
      ) : null}

      {wall?.can.team ? <TeamCard key={wall.id} wallId={wall.id} /> : null}

      <NotificationsCard business />

      {businessOnlyWhenSignedIn ? null : (
        <PressScale
          onPress={() => router.push("/")}
          accessibilityRole="link"
          style={shared.outline}
        >
          <Txt kind="strong">Give or find help as a neighbor</Txt>
        </PressScale>
      )}
      {account.businessRole === "admin" ? (
        <PressScale
          onPress={() => router.push("/business")}
          accessibilityRole="link"
          style={shared.outline}
        >
          <Txt kind="strong">Sign up another business</Txt>
        </PressScale>
      ) : null}
      <PressScale onPress={() => void signOut()} style={shared.outline}>
        <Txt kind="strong">Sign out</Txt>
      </PressScale>

      <Txt kind="h2" style={{ marginTop: 20 }}>
        Delete your account
      </Txt>
      <Txt kind="soft">
        This removes your name, email and sign-in for good, and takes you off
        every business's team. The business and its wall stay.
      </Txt>
      <HoldToConfirm
        label="Hold to delete my account"
        onConfirm={() => {
          setProblem(null);
          deleteAccount().catch(() =>
            setProblem("Your account was not deleted. Try again."),
          );
        }}
      />
      {problem ? <Txt style={{ color: colors.error }}>{problem}</Txt> : null}
    </Screen>
  );
}
