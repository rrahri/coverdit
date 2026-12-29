import { Tabs } from "expo-router/js-tabs";
import { TabBar } from "../../../components/TabBar";
import type { ArtName } from "../../../lib/art";

const PICTURES: Record<string, ArtName> = {
  index: "shop",
  website: "house",
  settings: "card",
  activity: "calendar",
};

export default function AdminTabs() {
  return (
    <Tabs
      tabBar={(props) => (
        <TabBar {...props} pictures={PICTURES} label="Admin" />
      )}
      screenOptions={{ headerShown: false }}
    >
      <Tabs.Screen name="index" options={{ title: "Sign-ups" }} />
      <Tabs.Screen name="website" options={{ title: "Website" }} />
      <Tabs.Screen name="settings" options={{ title: "App" }} />
      <Tabs.Screen name="activity" options={{ title: "Activity" }} />
    </Tabs>
  );
}
