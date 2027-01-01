import { Redirect } from "expo-router";
import { Tabs } from "expo-router/js-tabs";
import { TabBar } from "../../components/TabBar";
import { useConfig } from "../../lib/config";
import { useSession } from "../../lib/session";
import { useSide } from "../../lib/side";

// The neighbor side of the app: find help, give, and your own tickets and gifts.
// Someone who works at a business is sent to the business side instead, unless
// an admin of Coverdit has chosen to let them use both.
export default function TabsLayout() {
  const { welcomed, account } = useSession();
  const { businessOnlyWhenSignedIn } = useConfig().config.settings.business;
  // Someone here to find something has their tickets as a tab and no Give tab.
  const hidden = useSide().side === "need" ? ["give"] : ["held"];
  if (!welcomed) return <Redirect href="/welcome" />;
  if (account?.persona === "business" && businessOnlyWhenSignedIn) {
    return <Redirect href="/today" />;
  }
  return (
    <Tabs
      tabBar={(props) => <TabBar {...props} hidden={hidden} />}
      screenOptions={{ headerShown: false }}
    >
      <Tabs.Screen name="index" options={{ title: "Home" }} />
      <Tabs.Screen name="map" options={{ title: "Places" }} />
      <Tabs.Screen name="give" options={{ title: "Give" }} />
      <Tabs.Screen name="held" options={{ title: "Tickets" }} />
      <Tabs.Screen name="account" options={{ title: "You" }} />
    </Tabs>
  );
}
