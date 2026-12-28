import type { AppConfig, SignInRequest } from "@coverdit/shared";
import {
  GoogleSignin,
  isErrorWithCode,
  isSuccessResponse,
  statusCodes,
} from "@react-native-google-signin/google-signin";
import * as AppleAuthentication from "expo-apple-authentication";
import Constants from "expo-constants";
import * as Crypto from "expo-crypto";
import { Platform } from "react-native";

// Both return null when the person closes the sheet.

export async function askApple(): Promise<SignInRequest | null> {
  const nonce = Crypto.randomUUID();
  try {
    const credential = await AppleAuthentication.signInAsync({
      requestedScopes: [
        AppleAuthentication.AppleAuthenticationScope.EMAIL,
        AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
      ],
      // Apple puts this hash inside the signed token; the API compares it with `nonce`.
      nonce: await Crypto.digestStringAsync(
        Crypto.CryptoDigestAlgorithm.SHA256,
        nonce,
      ),
    });
    if (!credential.identityToken) throw new Error("no_token");
    const name = [
      credential.fullName?.givenName,
      credential.fullName?.familyName,
    ]
      .filter(Boolean)
      .join(" ");
    return {
      provider: "apple",
      idToken: credential.identityToken,
      nonce,
      ...(name ? { name } : {}),
    };
  } catch (err) {
    if ((err as { code?: string }).code === "ERR_REQUEST_CANCELED") return null;
    throw err;
  }
}

// On iOS the Google SDK crashes the app if its callback address was not built in, so the
// button shows only when both the binary and the API are set up for it.
export function googleReady(config: AppConfig): boolean {
  if (!config.googleWebClientId) return false;
  if (Platform.OS !== "ios") return true;
  return Boolean(
    config.googleIosClientId && Constants.expoConfig?.extra?.googleSignInIos,
  );
}

export async function askGoogle(
  config: AppConfig,
): Promise<SignInRequest | null> {
  GoogleSignin.configure({
    webClientId: config.googleWebClientId ?? undefined,
    iosClientId: config.googleIosClientId ?? undefined,
  });
  try {
    await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
    const response = await GoogleSignin.signIn();
    if (!isSuccessResponse(response)) return null;
    if (!response.data.idToken) throw new Error("no_token");
    return { provider: "google", idToken: response.data.idToken };
  } catch (err) {
    if (isErrorWithCode(err) && err.code === statusCodes.IN_PROGRESS) {
      return null;
    }
    throw err;
  }
}
