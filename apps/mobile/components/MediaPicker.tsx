import { PressScale, colors, radius } from "@coverdit/ui";
import { CameraView, useCameraPermissions } from "expo-camera";
import * as ImagePicker from "expo-image-picker";
import { type ComponentRef, useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { useConfig } from "../lib/config";
import { shared } from "../lib/styles";
import { Txt } from "./Txt";

export type PickedMedia = {
  uri: string;
  type: string;
  kind: "photo" | "video";
};

// How a business adds a picture of an item: take a photo, record a short video, or
// choose one already on the phone. Videos recorded here have no sound, so the app
// never needs the microphone; they play silently on a wall anyway.
export function MediaPicker({
  name,
  disabled = false,
  onPick,
  maxSeconds,
}: {
  // The longest video, when it is not an item's: a person's picture is shorter.
  maxSeconds?: number;
  // What the picture is of, for screen readers.
  name: string;
  disabled?: boolean;
  onPick: (file: PickedMedia) => void;
}) {
  const { wall } = useConfig().config.settings;
  const maxVideoSeconds = maxSeconds ?? wall.maxVideoSeconds;
  const [permission, askPermission] = useCameraPermissions();
  const [denied, setDenied] = useState(false);
  const [filming, setFilming] = useState(false);
  const what = name.trim() || "this item";

  const allowed = async () => {
    setDenied(false);
    const granted =
      permission?.granted || (await askPermission().catch(() => null))?.granted;
    if (!granted) setDenied(true);
    return Boolean(granted);
  };

  const photo = async () => {
    if (!(await allowed())) return;
    const result = await ImagePicker.launchCameraAsync({
      mediaTypes: ["images"],
      // Smaller files: quicker to send and kinder to the mobile data of the
      // people who will look at them.
      quality: 0.6,
    }).catch(() => null);
    const file = result?.assets?.[0];
    if (file) {
      onPick({
        uri: file.uri,
        type: file.mimeType ?? "image/jpeg",
        kind: "photo",
      });
    }
  };
  const library = async () => {
    setDenied(false);
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images", "videos"],
      quality: 0.6,
      videoMaxDuration: maxVideoSeconds,
    }).catch(() => null);
    const file = result?.assets?.[0];
    if (!file) return;
    const video = file.type === "video";
    onPick({
      uri: file.uri,
      type: file.mimeType ?? (video ? "video/mp4" : "image/jpeg"),
      kind: video ? "video" : "photo",
    });
  };

  if (filming) {
    return (
      <Recorder
        maxSeconds={maxVideoSeconds}
        onDone={(uri) => {
          setFilming(false);
          if (uri) {
            onPick({
              uri,
              type: uri.toLowerCase().endsWith(".mov")
                ? "video/quicktime"
                : "video/mp4",
              kind: "video",
            });
          }
        }}
      />
    );
  }
  return (
    <View style={{ gap: 8 }}>
      <View style={styles.wrap}>
        <PressScale
          disabled={disabled}
          accessibilityLabel={`Take a photo of ${what}`}
          onPress={() => void photo()}
          style={[shared.outline, styles.choice, disabled && shared.off]}
        >
          <Txt kind="strong">Take a photo</Txt>
        </PressScale>
        <PressScale
          disabled={disabled}
          accessibilityLabel={`Record a video of ${what}`}
          onPress={() => void allowed().then((ok) => ok && setFilming(true))}
          style={[shared.outline, styles.choice, disabled && shared.off]}
        >
          <Txt kind="strong">Record a video</Txt>
        </PressScale>
        <PressScale
          disabled={disabled}
          accessibilityLabel={`Choose a photo or video of ${what} from this phone`}
          onPress={() => void library()}
          style={[shared.outline, styles.choice, disabled && shared.off]}
        >
          <Txt kind="strong">Choose one</Txt>
        </PressScale>
      </View>
      {denied ? (
        <Txt style={shared.error} accessibilityLiveRegion="assertive">
          The camera is off for Coverdit. Turn it on in Settings, or choose a
          photo or video you already have.
        </Txt>
      ) : null}
    </View>
  );
}

// The camera, recording a short silent video. It stops by itself at the longest
// length an admin allows.
export function Recorder({
  maxSeconds,
  onDone,
  selfie = false,
}: {
  // A person filming themselves: the front camera, and a small file, since it
  // is only ever shown as a small circle.
  selfie?: boolean;
  maxSeconds: number;
  onDone: (uri: string | null) => void;
}) {
  const camera = useRef<ComponentRef<typeof CameraView>>(null);
  const [ready, setReady] = useState(false);
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!recording) return;
    const timer = setInterval(() => setSeconds((now) => now + 1), 1000);
    return () => clearInterval(timer);
  }, [recording]);

  const start = async () => {
    setFailed(false);
    setSeconds(0);
    setRecording(true);
    try {
      const video = await camera.current?.recordAsync({
        maxDuration: maxSeconds,
      });
      onDone(video?.uri ?? null);
    } catch {
      setRecording(false);
      setFailed(true);
    }
  };

  return (
    <View style={{ gap: 10 }}>
      <CameraView
        ref={camera}
        style={styles.camera}
        facing={selfie ? "front" : "back"}
        mirror={selfie}
        videoQuality={selfie ? "480p" : undefined}
        videoBitrate={selfie ? 1_500_000 : undefined}
        mode="video"
        mute
        onCameraReady={() => setReady(true)}
      />
      <Txt kind="soft" accessibilityLiveRegion="polite">
        {recording
          ? `Recording: ${seconds} of ${maxSeconds} seconds. No sound is recorded.`
          : `Up to ${maxSeconds} seconds. No sound is recorded.`}
      </Txt>
      {failed ? (
        <Txt style={shared.error} accessibilityLiveRegion="assertive">
          That did not record. Try again, or choose a video you already have.
        </Txt>
      ) : null}
      <View style={shared.row}>
        {recording ? (
          <PressScale
            accessibilityRole="button"
            onPress={() => camera.current?.stopRecording()}
            style={[shared.solid, shared.grow]}
          >
            <Txt kind="strong" style={shared.white}>
              Stop and use it
            </Txt>
          </PressScale>
        ) : (
          <>
            <PressScale
              accessibilityRole="button"
              disabled={!ready}
              onPress={() => void start()}
              style={[shared.solid, shared.grow, !ready && shared.off]}
            >
              <Txt kind="strong" style={shared.white}>
                Start recording
              </Txt>
            </PressScale>
            <PressScale
              accessibilityRole="button"
              onPress={() => onDone(null)}
              style={shared.outline}
            >
              <Txt kind="strong">Cancel</Txt>
            </PressScale>
          </>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  choice: { flexGrow: 1 },
  camera: {
    height: 300,
    borderRadius: radius,
    overflow: "hidden",
    backgroundColor: colors.navy,
  },
});
