import type { Account } from "@coverdit/shared";
import { PressScale, colors, radius } from "@coverdit/ui";
import { useCameraPermissions } from "expo-camera";
import * as ImagePicker from "expo-image-picker";
import { useState } from "react";
import {
  ActivityIndicator,
  Modal,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ApiError, api } from "../lib/api";
import { shared } from "../lib/styles";
import { Avatar } from "./Avatar";
import { Recorder } from "./MediaPicker";
import { Txt } from "./Txt";

type Local = { kind: "photo" | "video"; uri: string };

// A picture is only ever shown as a small circle, so it is cropped square and
// kept small: a small file is what makes sending it quick.
const PHOTO: ImagePicker.ImagePickerOptions = {
  allowsEditing: true,
  aspect: [1, 1],
  quality: 0.5,
};

// The person's picture with a plus on it. Tapping it offers a photo, a short
// video or one already on the phone. The new picture shows at once, from the
// phone, while it is sent.
export function AvatarEditor({
  account,
  initials,
  maxSeconds,
  size = 72,
  onChanged,
}: {
  account: Account;
  initials: string | null;
  maxSeconds: number;
  size?: number;
  onChanged: () => Promise<unknown>;
}) {
  const insets = useSafeAreaInsets();
  const [permission, askPermission] = useCameraPermissions();
  const [open, setOpen] = useState<"menu" | "filming" | null>(null);
  const [local, setLocal] = useState<Local | null>(null);
  const [removed, setRemoved] = useState(false);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const send = (file: Local, type: string) => {
    setOpen(null);
    setProblem(null);
    setRemoved(false);
    setLocal(file);
    setSending(true);
    api
      .setAvatar(file.uri, type)
      .then(() => onChanged())
      .catch((err: unknown) => {
        setLocal(null);
        setProblem(
          err instanceof ApiError && err.code === "media_too_big"
            ? "That file is too big. Try a shorter video or a smaller photo."
            : "Your picture was not saved. Check your connection and try again.",
        );
      })
      .finally(() => setSending(false));
  };

  const camera = async () => {
    const granted =
      permission?.granted || (await askPermission().catch(() => null))?.granted;
    if (!granted) {
      setOpen(null);
      setProblem(
        "The camera is off for Coverdit. Turn it on in Settings, or choose a photo or video you already have.",
      );
    }
    return Boolean(granted);
  };
  const photo = async () => {
    if (!(await camera())) return;
    const result = await ImagePicker.launchCameraAsync({
      ...PHOTO,
      mediaTypes: ["images"],
      cameraType: ImagePicker.CameraType.front,
    }).catch(() => null);
    const file = result?.assets?.[0];
    if (file) {
      send({ kind: "photo", uri: file.uri }, file.mimeType ?? "image/jpeg");
    }
  };
  const library = async () => {
    const result = await ImagePicker.launchImageLibraryAsync({
      ...PHOTO,
      mediaTypes: ["images", "videos"],
      videoMaxDuration: maxSeconds,
      // A video from the phone is made smaller before it is sent.
      videoExportPreset: ImagePicker.VideoExportPreset.H264_640x480,
      videoQuality: ImagePicker.UIImagePickerControllerQualityType.Medium,
    }).catch(() => null);
    const file = result?.assets?.[0];
    if (!file) return;
    const video = file.type === "video";
    send(
      { kind: video ? "video" : "photo", uri: file.uri },
      file.mimeType ?? (video ? "video/mp4" : "image/jpeg"),
    );
  };
  const remove = () => {
    setOpen(null);
    setProblem(null);
    setLocal(null);
    setRemoved(true);
    setSending(true);
    api
      .removeAvatar()
      .then(() => onChanged())
      .catch(() => {
        setRemoved(false);
        setProblem("That did not save. Try again.");
      })
      .finally(() => setSending(false));
  };

  const has = Boolean(local || (account.avatar && !removed));
  const choice = (label: string, onPress: () => void, danger = false) => (
    <PressScale onPress={onPress} style={styles.choice}>
      <Txt kind="strong" style={danger && { color: colors.error }}>
        {label}
      </Txt>
    </PressScale>
  );

  return (
    <View style={{ gap: 6 }}>
      <PressScale
        disabled={sending}
        accessibilityRole="button"
        accessibilityLabel={has ? "Change your picture" : "Add your picture"}
        onPress={() => setOpen("menu")}
        style={{ width: size, height: size }}
      >
        <Avatar
          size={size}
          avatar={removed ? null : account.avatar}
          local={local}
          initials={initials}
        />
        <View style={styles.plus}>
          {sending ? (
            <ActivityIndicator size="small" color={colors.white} />
          ) : (
            <Txt kind="strong" style={styles.plusText}>
              +
            </Txt>
          )}
        </View>
      </PressScale>
      {problem ? (
        <Txt style={shared.error} accessibilityLiveRegion="assertive">
          {problem}
        </Txt>
      ) : null}

      <Modal
        visible={open !== null}
        transparent
        animationType="slide"
        onRequestClose={() => setOpen(null)}
      >
        <Pressable
          style={styles.shade}
          accessibilityLabel="Close"
          onPress={() => setOpen(null)}
        />
        <View style={[styles.sheet, { paddingBottom: insets.bottom + 16 }]}>
          {open === "filming" ? (
            <Recorder
              selfie
              maxSeconds={maxSeconds}
              onDone={(uri) => {
                if (!uri) return setOpen(null);
                send(
                  { kind: "video", uri },
                  uri.toLowerCase().endsWith(".mov")
                    ? "video/quicktime"
                    : "video/mp4",
                );
              }}
            />
          ) : (
            <>
              {choice("Take a photo", () => void photo())}
              {choice(
                `Record a ${maxSeconds} second video`,
                () => void camera().then((ok) => ok && setOpen("filming")),
              )}
              {choice("Choose from this phone", () => void library())}
              {has ? choice("Remove my picture", remove, true) : null}
              {choice("Cancel", () => setOpen(null))}
            </>
          )}
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  plus: {
    position: "absolute",
    right: -4,
    bottom: -4,
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.teal,
    borderWidth: 2,
    borderColor: colors.white,
  },
  plusText: { color: colors.white, fontSize: 18, lineHeight: 20 },
  shade: { flex: 1, backgroundColor: "rgba(0,0,0,0.4)" },
  sheet: {
    gap: 8,
    padding: 16,
    backgroundColor: colors.white,
    borderTopLeftRadius: radius,
    borderTopRightRadius: radius,
  },
  choice: {
    minHeight: 52,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius,
    borderWidth: 1,
    borderColor: colors.navy,
  },
});
