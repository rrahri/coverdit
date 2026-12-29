import type { AdminSignup } from "@coverdit/shared";
import { colors } from "@coverdit/ui";
import { Image } from "expo-image";
import { StyleSheet, View } from "react-native";
import { useAdmin } from "../../lib/admin";
import { isOrg } from "../../lib/adminWords";
import { API_URL } from "../../lib/api";
import { Art } from "../Art";

// The logo a business sent, approved or not. It is kept in memory only, never on the
// phone's disk, because only admins may see one that is not approved.
export function Logo({ signup, size }: { signup: AdminSignup; size: number }) {
  const { headers } = useAdmin();
  const box = [styles.box, { width: size, height: size }];
  if (!signup.hasLogo) {
    return (
      <View style={box}>
        <Art
          name={
            isOrg(signup)
              ? "shop"
              : signup.kind === "donor"
                ? "gives"
                : "person"
          }
          size={size * 0.62}
        />
      </View>
    );
  }
  return (
    <Image
      source={{
        uri: `${API_URL}/admin/api/signups/${signup.id}/logo`,
        headers,
      }}
      cachePolicy="memory"
      contentFit="contain"
      transition={150}
      accessibilityLabel={`Logo sent by ${signup.organizationName ?? "this organization"}`}
      style={box}
    />
  );
}

const styles = StyleSheet.create({
  box: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
});
