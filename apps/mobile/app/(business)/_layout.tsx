import { Redirect } from "expo-router";
import { Tabs } from "expo-router/js-tabs";
import { TabBar } from "../../components/TabBar";
import { BusinessProvider, useBusiness } from "../../lib/business";
import { useSession } from "../../lib/session";

function BusinessTabs() {
  const { wall } = useBusiness();
  // The money tab is the admin's. It is left out, not greyed out, for everyone
  // else, and the API refuses it too.
  const hidden = wall?.can.payments ? [] : ["money"];
  return (
    <Tabs
      tabBar={(props) => <TabBar {...props} hidden={hidden} />}
      screenOptions={{ headerShown: false }}
    >
      <Tabs.Screen name="today" options={{ title: "Today" }} />
      <Tabs.Screen name="menu" options={{ title: "Menu" }} />
      <Tabs.Screen name="schedule" options={{ title: "Times" }} />
      <Tabs.Screen name="money" options={{ title: "Money" }} />
      <Tabs.Screen name="profile" options={{ title: "You" }} />
    </Tabs>
  );
}

// The business side of the app: what someone who works at a business sees once
// they are signed in. Anyone else is sent to the neighbor side.
export default function BusinessLayout() {
  const { account, welcomed } = useSession();
  if (!welcomed) return <Redirect href="/welcome" />;
  if (account?.persona !== "business") return <Redirect href="/" />;
  return (
    <BusinessProvider>
      <BusinessTabs />
    </BusinessProvider>
  );
}
