import type { ConfigContext, ExpoConfig } from "expo/config";

// app.json holds the static config, and is the file `eas init` writes the project ID into.
// This file adds the parts that depend on values supplied at build time.
//
// Build-time environment variables (set them as EAS environment variables):
//   GOOGLE_IOS_URL_SCHEME        reversed iOS OAuth client ID, "com.googleusercontent.apps.…"
//   GOOGLE_MAPS_ANDROID_API_KEY  required for maps on Android
//   GOOGLE_MAPS_IOS_API_KEY      optional; without it iOS uses Apple Maps only
export default ({ config }: ConfigContext): ExpoConfig => {
  const plugins: NonNullable<ExpoConfig["plugins"]> = [
    ...(config.plugins ?? []),
  ];

  // The Google Sign-In plugin throws without a URL scheme, so add it only once one exists.
  // The native module is compiled in either way; this only registers the callback URL.
  const googleIosUrlScheme = process.env.GOOGLE_IOS_URL_SCHEME;
  if (googleIosUrlScheme) {
    plugins.push([
      "@react-native-google-signin/google-signin",
      { iosUrlScheme: googleIosUrlScheme },
    ]);
  }

  plugins.push([
    "react-native-maps",
    {
      androidGoogleMapsApiKey: process.env.GOOGLE_MAPS_ANDROID_API_KEY,
      iosGoogleMapsApiKey: process.env.GOOGLE_MAPS_IOS_API_KEY,
    },
  ]);

  const projectId: string | undefined = config.extra?.eas?.projectId;

  return {
    ...config,
    name: config.name ?? "Coverdit",
    slug: config.slug ?? "coverdit",
    plugins,
    // Lets the app hide what this binary was built without.
    extra: {
      ...config.extra,
      googleSignInIos: Boolean(googleIosUrlScheme),
      androidMaps: Boolean(process.env.GOOGLE_MAPS_ANDROID_API_KEY),
    },
    updates: projectId
      ? { ...config.updates, url: `https://u.expo.dev/${projectId}` }
      : config.updates,
  };
};
