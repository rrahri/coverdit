import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import { api } from "./api";
import { DEMO } from "./demo";

// "on": this phone gets them. "ask": the person can turn them on. "blocked": they
// said no to the phone's own question, so only Settings can change it.
// "unavailable": this phone cannot get them (a simulator, or not set up yet).
export type PushState = "on" | "ask" | "blocked" | "unavailable";

// Set to "off" when someone turns notifications off inside the app, so opening the
// app does not quietly turn them back on.
const CHOICE = "coverdit.push";
// The address last given to the API, kept so signing out can take it back.
let sent: string | null = null;

// A notification that arrives while the app is open still shows as a banner.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
});

const usable = () => !DEMO && Device.isDevice && Platform.OS !== "web";

export async function pushState(): Promise<PushState> {
  if (!usable()) return "unavailable";
  const [permission, choice] = await Promise.all([
    Notifications.getPermissionsAsync(),
    AsyncStorage.getItem(CHOICE),
  ]);
  if (permission.granted) return choice === "off" ? "ask" : "on";
  return permission.canAskAgain ? "ask" : "blocked";
}

// Gets this phone's address from Expo and gives it to the API. False when the
// phone has none, as on Android before its notification service is set up.
async function register(): Promise<boolean> {
  try {
    if (Platform.OS === "android") {
      await Notifications.setNotificationChannelAsync("default", {
        name: "Coverdit",
        importance: Notifications.AndroidImportance.DEFAULT,
      });
    }
    const projectId: string | undefined =
      Constants.expoConfig?.extra?.eas?.projectId ??
      Constants.easConfig?.projectId;
    if (!projectId) return false;
    const { data: token } = await Notifications.getExpoPushTokenAsync({
      projectId,
    });
    await api.savePushToken({
      token,
      platform: Platform.OS === "android" ? "android" : "ios",
    });
    sent = token;
    return true;
  } catch {
    return false;
  }
}

// Run when someone signs in and when the app opens signed in. It never asks: it
// only keeps the address current for a phone that already said yes.
export async function syncPush(): Promise<void> {
  if ((await pushState().catch(() => "unavailable")) === "on") await register();
}

// The person tapped "Turn on notifications". This is the only place the phone's
// own question is asked.
export async function turnOnPush(): Promise<PushState> {
  if (!usable()) return "unavailable";
  let permission = await Notifications.getPermissionsAsync();
  if (!permission.granted && permission.canAskAgain) {
    permission = await Notifications.requestPermissionsAsync();
  }
  if (!permission.granted) return permission.canAskAgain ? "ask" : "blocked";
  if (!(await register())) return "unavailable";
  await AsyncStorage.removeItem(CHOICE).catch(() => {});
  return "on";
}

async function takeBack() {
  try {
    const token =
      sent ??
      (
        await Notifications.getExpoPushTokenAsync({
          projectId: Constants.expoConfig?.extra?.eas?.projectId,
        })
      ).data;
    await api.removePushToken(token);
  } catch {
    // Best effort: a phone that stays registered only gets notifications meant
    // for whoever signs in on it next.
  }
  sent = null;
}

export async function turnOffPush(): Promise<PushState> {
  await AsyncStorage.setItem(CHOICE, "off").catch(() => {});
  await takeBack();
  return "ask";
}

// Signing out: this phone stops getting that person's notifications. Only when it
// was getting them, so signing out never waits on a phone that has none.
export async function forgetPush(): Promise<void> {
  if (sent || (await pushState().catch(() => "unavailable")) === "on") {
    // Never longer than a few seconds, so a bad connection cannot hold up
    // signing out.
    await Promise.race([
      takeBack(),
      new Promise((done) => setTimeout(done, 4000)),
    ]);
  }
}

// The screen a tapped notification opens, or null. Only paths inside the app.
export function pathFrom(
  response: Notifications.NotificationResponse | null | undefined,
): string | null {
  const url = response?.notification.request.content.data?.url;
  return typeof url === "string" && /^\/[a-z][\w/-]*$/.test(url) ? url : null;
}
