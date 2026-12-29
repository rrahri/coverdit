import { colors } from "@coverdit/ui";
import { Stack } from "expo-router";
import { View } from "react-native";
import { Gate } from "../../components/admin/Gate";
import { AdminProvider, useAdmin } from "../../lib/admin";

function Guarded() {
  const { ready, email } = useAdmin();
  if (!ready)
    return <View style={{ flex: 1, backgroundColor: colors.white }} />;
  if (!email) return <Gate />;
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.white },
      }}
    />
  );
}

// Every screen under /admin, including one opened from a link, sits behind the gate.
export default function AdminLayout() {
  return (
    <AdminProvider>
      <Guarded />
    </AdminProvider>
  );
}
