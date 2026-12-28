import { Redirect } from "expo-router";
import { Tabs } from "expo-router/js-tabs";
import { TabBar } from "../../components/TabBar";
import { useSession } from "../../lib/session";

export default function TabsLayout() {
  const { welcomed } = useSession();
  if (!welcomed) return <Redirect href="/welcome" />;
  return (
    <Tabs
      tabBar={(props) => <TabBar {...props} />}
      screenOptions={{ headerShown: false }}
    >
      <Tabs.Screen name="index" options={{ title: "Home" }} />
      <Tabs.Screen name="map" options={{ title: "Places" }} />
      <Tabs.Screen name="give" options={{ title: "Give" }} />
      <Tabs.Screen name="account" options={{ title: "You" }} />
    </Tabs>
  );
}
