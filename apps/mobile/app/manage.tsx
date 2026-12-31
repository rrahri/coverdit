import { PressScale } from "@coverdit/ui";
import { Redirect, router } from "expo-router";
import { BackLink } from "../components/BackLink";
import { NoBusiness } from "../components/BusinessScreen";
import { Screen } from "../components/Screen";
import { Txt } from "../components/Txt";
import { useSession } from "../lib/session";
import { shared } from "../lib/styles";

// Where "Your business" links, emails and notifications land. Someone who works
// at a business goes straight to the business side; anyone else is told how to
// get there.
export default function Manage() {
  const { account } = useSession();
  if (account?.persona === "business") return <Redirect href="/today" />;
  return (
    <Screen>
      <BackLink home="/account" />
      <Txt kind="h1">Your business</Txt>
      {account ? (
        <NoBusiness />
      ) : (
        <>
          <Txt>
            Sign in with the account your business uses. If you were sent a
            code, use it to set up your sign-in.
          </Txt>
          <PressScale
            onPress={() => router.push("/welcome")}
            accessibilityRole="link"
            style={shared.solid}
          >
            <Txt kind="strong" style={shared.white}>
              Sign in
            </Txt>
          </PressScale>
          <PressScale
            onPress={() => router.push("/invite")}
            accessibilityRole="link"
            style={shared.outline}
          >
            <Txt kind="strong">I have a sign-in code</Txt>
          </PressScale>
        </>
      )}
    </Screen>
  );
}
