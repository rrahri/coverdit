import {
  type ChecklistStep,
  type ManagedItem,
  type ManagedWall,
  type PendingBusiness,
  ticketCodeFrom,
} from "@coverdit/shared";
import {
  PressScale,
  RiseIn,
  SkeletonHandoff,
  ToggleSquash,
  colors,
  radius,
  useMotion,
} from "@coverdit/ui";
import { CameraView, useCameraPermissions } from "expo-camera";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { TextInput, View } from "react-native";
import { BackLink } from "../components/BackLink";
import { ItemMedia } from "../components/ItemMedia";
import { MediaPicker, type PickedMedia } from "../components/MediaPicker";
import { NotificationsCard } from "../components/NotificationsCard";
import { PickupEditor } from "../components/PickupEditor";
import { Screen } from "../components/Screen";
import { Txt } from "../components/Txt";
import { ApiError, api, privateImage } from "../lib/api";
import { useConfig } from "../lib/config";
import { centsFromText, usdShort } from "../lib/format";
import { shared } from "../lib/styles";

// The words for each first step. Which steps a business gets, and whether the list
// shows at all, is decided by the API from the admin's settings.
const STEP_TEXT: Record<ChecklistStep["id"], string> = {
  approved: "Coverdit approves your business",
  first_item: "Add your first item",
  item_photo: "Add a photo or video to an item",
  own_stock: "Put some on your wall with +",
  first_handover: "Hand over your first ticket",
};

function Checklist({ wall }: { wall: ManagedWall }) {
  const left = wall.checklist.filter((step) => !step.done).length;
  // Nothing to show once every step is done, or when an admin has switched it off.
  if (left === 0) return null;
  return (
    <View style={shared.card} accessibilityLabel="Getting started">
      <Txt kind="strong">Getting started</Txt>
      <Txt kind="soft">{left === 1 ? "1 step left" : `${left} steps left`}</Txt>
      {wall.checklist.map((step) => (
        <View
          key={step.id}
          accessible
          accessibilityLabel={`${STEP_TEXT[step.id]}, ${step.done ? "done" : "not done yet"}`}
          style={{ flexDirection: "row", gap: 12, alignItems: "center" }}
        >
          <View
            style={{
              width: 26,
              height: 26,
              borderRadius: 13,
              alignItems: "center",
              justifyContent: "center",
              borderWidth: 2,
              borderColor: step.done ? colors.teal : colors.line,
              backgroundColor: step.done ? colors.teal : "transparent",
            }}
          >
            {step.done ? (
              <Txt kind="strong" style={{ color: colors.white }}>
                ✓
              </Txt>
            ) : null}
          </View>
          <Txt style={[shared.grow, step.done && { color: colors.text }]}>
            {STEP_TEXT[step.id]}
          </Txt>
        </View>
      ))}
      {wall.kind === "many_locations" ? (
        <Txt kind="soft">
          For now each location signs up and keeps its own wall.
        </Txt>
      ) : null}
    </View>
  );
}

// The business's logo, with buttons to add, change or remove it. Works while the
// business waits for approval too, so the logo is ready when it goes public.
function Logo({
  id,
  name,
  logoUrl,
  reload,
}: {
  id: string;
  name: string;
  logoUrl: string | null;
  reload: () => Promise<void>;
}) {
  const { config } = useConfig();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  if (!config.settings.business.logoUploadEnabled && !logoUrl) return null;

  const run = async (action: () => Promise<unknown>) => {
    setProblem(null);
    setBusy(true);
    try {
      await action();
      await reload();
    } catch (err) {
      setProblem(problemText(err));
    } finally {
      setBusy(false);
    }
  };
  const choose = async () => {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      // A square crop, and a smaller file: a logo is shown small.
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.6,
    }).catch(() => null);
    const file = result?.assets?.[0];
    if (!file) return;
    await run(() =>
      api.uploadLogo(id, file.uri, file.mimeType ?? "image/jpeg"),
    );
  };

  return (
    <View style={shared.row}>
      {logoUrl ? (
        <Image
          source={privateImage(logoUrl)}
          accessibilityLabel={`Logo of ${name}`}
          contentFit="contain"
          style={{
            width: 64,
            height: 64,
            borderRadius: 10,
            backgroundColor: colors.mist,
          }}
        />
      ) : null}
      <View style={[shared.grow, { gap: 8 }]}>
        {config.settings.business.logoUploadEnabled ? (
          <PressScale
            disabled={busy}
            accessibilityRole="button"
            onPress={() => void choose()}
            style={[shared.outline, busy && shared.off]}
          >
            <Txt kind="strong">
              {busy ? "Sending…" : logoUrl ? "Change logo" : "Add your logo"}
            </Txt>
          </PressScale>
        ) : null}
        {logoUrl && !busy ? (
          <PressScale
            accessibilityRole="button"
            accessibilityLabel="Remove logo"
            onPress={() => void run(() => api.removeLogo(id))}
          >
            <Txt kind="soft">Remove logo</Txt>
          </PressScale>
        ) : null}
        {problem ? <Txt style={shared.error}>{problem}</Txt> : null}
      </View>
    </View>
  );
}

function Waiting({
  business,
  reload,
}: { business: PendingBusiness; reload: () => Promise<void> }) {
  return (
    <View style={shared.card}>
      <Txt kind="h2">{business.name}</Txt>
      <Logo
        id={business.id}
        name={business.name}
        logoUrl={business.logoUrl}
        reload={reload}
      />
      <Txt kind="strong">Waiting for Coverdit to approve it</Txt>
      <Txt kind="soft">
        Someone from Coverdit looks at every sign-up. Once it is approved, your
        wall opens here and you can add what you offer.
      </Txt>
    </View>
  );
}

function problemText(err: unknown): string {
  switch (err instanceof ApiError ? err.code : "") {
    case "code_not_found":
      return "That code is not for this place, or it was already used.";
    case "code_expired":
      return "That code ran out of time. The item is back on the wall.";
    case "price_too_high":
      return "That price is above the most Coverdit allows for one item.";
    case "too_many_items":
      return "This wall has as many items as Coverdit allows. Remove one first.";
    case "too_many":
      return "That is more than Coverdit allows you to put up at once.";
    case "has_covered_items":
      return "A giver has paid for some of these and they are still waiting. Pause the item instead; it leaves the wall when the last one is claimed.";
    case "media_too_big":
      return "That file is too big. Choose a smaller photo or a shorter video.";
    case "media_type_not_allowed":
      return "That kind of file does not work here. Choose a photo, or a video from your library.";
    case "media_off":
      return "Photos and videos are switched off right now.";
    case "invalid_request":
      return "Check the name and the price.";
    case "unreachable":
      return "We couldn't reach Coverdit. Check your connection and try again.";
    default:
      return "That did not save. Try again.";
  }
}

// The name, words and price of an item, for adding one or changing one.
function ItemForm({
  item,
  onSave,
  saveLabel,
}: {
  item?: ManagedItem;
  onSave: (
    input: {
      name: string;
      description: string;
      priceCents: number;
      active: boolean;
    },
    // A photo or video chosen while adding a new item.
    media: PickedMedia | null,
  ) => Promise<boolean>;
  saveLabel: string;
}) {
  const { config } = useConfig();
  const [name, setName] = useState(item?.name ?? "");
  const [description, setDescription] = useState(item?.description ?? "");
  const [price, setPrice] = useState(item ? String(item.priceCents / 100) : "");
  const [active, setActive] = useState(item?.active ?? true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const max = config.settings.wall.maxItemCents;
  const [media, setMedia] = useState<PickedMedia | null>(null);
  const withMedia = !item && config.settings.wall.mediaEnabled;

  const save = async () => {
    const priceCents = centsFromText(price || "0");
    if (!name.trim()) return setError("Give the item a name.");
    if (priceCents === null || priceCents > max) {
      return setError(
        `Enter a price from $0 to ${usdShort(max)}. Use 0 for something you give for free.`,
      );
    }
    setError(null);
    setBusy(true);
    const saved = await onSave(
      {
        name: name.trim(),
        description: description.trim(),
        priceCents,
        active,
      },
      media,
    );
    setBusy(false);
    if (saved && !item) {
      setMedia(null);
      setName("");
      setDescription("");
      setPrice("");
    }
  };

  return (
    <View style={{ gap: 10 }}>
      <TextInput
        value={name}
        onChangeText={setName}
        placeholder="Name, like Hot meal"
        placeholderTextColor={colors.text}
        accessibilityLabel="Item name"
        maxLength={60}
        style={shared.input}
      />
      <TextInput
        value={description}
        onChangeText={setDescription}
        placeholder="A few words about it (optional)"
        placeholderTextColor={colors.text}
        accessibilityLabel="A few words about it, optional"
        maxLength={140}
        style={shared.input}
      />
      <TextInput
        value={price}
        onChangeText={setPrice}
        placeholder="Price in dollars, or 0 if free"
        placeholderTextColor={colors.text}
        accessibilityLabel="Price in dollars, or 0 if free"
        keyboardType="decimal-pad"
        maxLength={7}
        style={shared.input}
      />
      {item ? (
        <View style={shared.row}>
          <ToggleSquash
            value={active}
            onChange={setActive}
            label="Givers can cover more of this"
          />
          <Txt style={shared.grow}>Givers can cover more of this</Txt>
        </View>
      ) : null}
      {withMedia ? (
        media ? (
          <View style={{ gap: 8 }}>
            {media.kind === "photo" ? (
              <Image
                source={{ uri: media.uri }}
                style={{
                  width: "100%",
                  aspectRatio: 4 / 3,
                  borderRadius: radius,
                }}
                contentFit="cover"
                accessibilityLabel="The photo you chose"
              />
            ) : (
              <View style={shared.notice}>
                <Txt style={shared.grow}>Your video is ready to send.</Txt>
              </View>
            )}
            <PressScale
              disabled={busy}
              onPress={() => setMedia(null)}
              style={shared.outline}
            >
              <Txt kind="strong">Use a different one</Txt>
            </PressScale>
          </View>
        ) : (
          <>
            <Txt kind="soft">
              Add a photo or a short video so people can see what this is
              without reading.
            </Txt>
            <MediaPicker name={name} disabled={busy} onPick={setMedia} />
          </>
        )
      ) : null}
      {busy && media ? (
        <Txt kind="soft" accessibilityLiveRegion="polite">
          Sending it. A video can take a minute.
        </Txt>
      ) : null}
      {error ? <Txt style={shared.error}>{error}</Txt> : null}
      <PressScale
        disabled={busy}
        onPress={() => void save()}
        style={[shared.solid, busy && shared.off]}
      >
        <Txt kind="strong" style={shared.white}>
          {saveLabel}
        </Txt>
      </PressScale>
    </View>
  );
}

function ItemCard({
  item,
  run,
}: {
  item: ManagedItem;
  run: (action: () => Promise<unknown>) => Promise<boolean>;
}) {
  const { config } = useConfig();
  const { mediaEnabled } = config.settings.wall;
  const [editing, setEditing] = useState(false);
  const [sending, setSending] = useState(false);
  const fromGivers = item.available - item.ownStock;

  const send = async (file: PickedMedia) => {
    setSending(true);
    await run(() => api.uploadItemMedia(item.id, file.uri, file.type));
    setSending(false);
  };

  return (
    <View style={shared.card}>
      <ItemMedia media={item.media} name={item.name} own />
      {mediaEnabled ? (
        <>
          {item.media ? null : (
            <Txt kind="soft">
              Add a photo or a short video so people can see what this is
              without reading.
            </Txt>
          )}
          <MediaPicker
            name={item.name}
            disabled={sending}
            onPick={(file) => void send(file)}
          />
          {sending ? (
            <Txt kind="soft" accessibilityLiveRegion="polite">
              Sending it. A video can take a minute.
            </Txt>
          ) : null}
          {item.media && !sending ? (
            <PressScale
              accessibilityLabel={`Remove the ${item.media.kind} of ${item.name}`}
              onPress={() => void run(() => api.removeItemMedia(item.id))}
              style={shared.outline}
            >
              <Txt kind="strong">Remove the {item.media.kind}</Txt>
            </PressScale>
          ) : null}
        </>
      ) : null}
      <View style={shared.row}>
        <View style={shared.grow}>
          <Txt kind="strong">{item.name}</Txt>
          <Txt kind="soft">
            {item.available} waiting
            {fromGivers > 0 ? ` (${fromGivers} paid for by givers)` : ""}
            {item.held ? `, ${item.held} being held` : ""}
            {item.redeemed ? `, ${item.redeemed} handed over` : ""}
          </Txt>
          {item.active ? null : (
            <Txt kind="soft">Paused: givers cannot cover more.</Txt>
          )}
        </View>
        <Txt kind="h2">
          {item.priceCents ? usdShort(item.priceCents) : "Free"}
        </Txt>
      </View>

      <Txt kind="soft">Put up by you, free to the person:</Txt>
      <View style={shared.row}>
        <PressScale
          accessibilityLabel={`One fewer ${item.name} from you`}
          disabled={item.ownStock === 0}
          onPress={() =>
            void run(() => api.setStock(item.id, item.ownStock - 1))
          }
          style={[shared.outline, item.ownStock === 0 && shared.off]}
        >
          <Txt kind="h2">−</Txt>
        </PressScale>
        <Txt kind="h2" accessibilityLabel={`${item.ownStock} from you`}>
          {item.ownStock}
        </Txt>
        <PressScale
          accessibilityLabel={`One more ${item.name} from you`}
          onPress={() =>
            void run(() => api.setStock(item.id, item.ownStock + 1))
          }
          style={shared.outline}
        >
          <Txt kind="h2">+</Txt>
        </PressScale>
        <View style={shared.grow} />
        <PressScale onPress={() => setEditing(!editing)} style={shared.outline}>
          <Txt kind="strong">{editing ? "Close" : "Change"}</Txt>
        </PressScale>
      </View>

      {editing ? (
        <>
          <ItemForm
            item={item}
            saveLabel="Save changes"
            onSave={async (input) => {
              const saved = await run(() => api.saveItem(item.id, input));
              if (saved) setEditing(false);
              return saved;
            }}
          />
          <PressScale
            accessibilityLabel={`Remove ${item.name} from the wall`}
            onPress={() => void run(() => api.removeItem(item.id))}
            style={[shared.outline, { borderColor: colors.error }]}
          >
            <Txt kind="strong" style={{ color: colors.error }}>
              Remove from the wall
            </Txt>
          </PressScale>
        </>
      ) : null}
    </View>
  );
}

function WallPanel({
  wall,
  reload,
}: { wall: ManagedWall; reload: () => Promise<void> }) {
  const { success } = useMotion();
  const [code, setCode] = useState("");
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);

  // Runs a change, shows what went wrong if it did, and refreshes the numbers.
  const run = async (action: () => Promise<unknown>) => {
    setNote(null);
    try {
      await action();
      await reload();
      return true;
    } catch (err) {
      setNote({ text: problemText(err), bad: true });
      return false;
    }
  };

  const handOver = (given = code.trim()) =>
    run(async () => {
      const { itemName } = await api.handOver(wall.id, given);
      success();
      setCode("");
      setNote({ text: `Hand over: ${itemName}. Marked as given.`, bad: false });
    });

  // Scanning the QR code on the person's ticket, instead of typing its letters.
  const { scanEnabled } = useConfig().config.settings.wall;
  const [permission, askPermission] = useCameraPermissions();
  const [scanning, setScanning] = useState(false);
  const reading = useRef(false);
  const startScan = async () => {
    setNote(null);
    const allowed =
      permission?.granted || (await askPermission().catch(() => null))?.granted;
    if (!allowed) {
      return setNote({
        text: "The camera is off for Coverdit. Turn it on in Settings, or type the code.",
        bad: true,
      });
    }
    reading.current = false;
    setScanning(true);
  };
  const scanned = ({ data }: { data: string }) => {
    // The camera reports the same code many times a second; act on the first.
    if (reading.current) return;
    const found = ticketCodeFrom(data);
    if (!found) return;
    reading.current = true;
    setScanning(false);
    void handOver(found);
  };

  return (
    <RiseIn style={{ gap: 14 }}>
      <Txt kind="h2">{wall.name}</Txt>
      <Logo
        id={wall.id}
        name={wall.name}
        logoUrl={wall.logoUrl}
        reload={reload}
      />
      <Checklist wall={wall} />
      {wall.live ? null : (
        <View style={shared.notice}>
          <Txt style={shared.grow}>
            This wall is not public yet. You can get it ready now: add what you
            offer and when people can pick up. People will see it once Coverdit
            has approved the business.
          </Txt>
        </View>
      )}

      <PickupEditor
        pickup={wall.pickup}
        onSave={(next) => run(() => api.savePickup(wall.id, next))}
        onClear={() => run(() => api.clearPickup(wall.id))}
      />

      <Txt kind="strong">Someone is at the counter</Txt>
      {scanEnabled ? (
        scanning ? (
          <View style={{ gap: 10 }}>
            <CameraView
              style={{ height: 280, borderRadius: radius, overflow: "hidden" }}
              facing="back"
              barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
              onBarcodeScanned={scanned}
            />
            <Txt kind="soft" accessibilityLiveRegion="polite">
              Point the camera at the square code on their screen.
            </Txt>
            <PressScale
              accessibilityRole="button"
              onPress={() => setScanning(false)}
              style={shared.outline}
            >
              <Txt kind="strong">Stop scanning</Txt>
            </PressScale>
          </View>
        ) : (
          <PressScale
            accessibilityRole="button"
            onPress={() => void startScan()}
            style={shared.solid}
          >
            <Txt kind="strong" style={shared.white}>
              Scan their code
            </Txt>
          </PressScale>
        )
      ) : null}
      {scanEnabled ? <Txt kind="soft">Or type it:</Txt> : null}
      <View style={shared.row}>
        <TextInput
          value={code}
          onChangeText={(text) => setCode(text.toUpperCase())}
          placeholder="Their code"
          placeholderTextColor={colors.text}
          accessibilityLabel="The code on the person's ticket"
          autoCapitalize="characters"
          autoCorrect={false}
          maxLength={8}
          style={[shared.input, shared.grow]}
        />
        <PressScale
          disabled={code.trim().length < 4}
          onPress={() => void handOver()}
          style={[shared.solid, code.trim().length < 4 && shared.off]}
        >
          <Txt kind="strong" style={shared.white}>
            Hand over
          </Txt>
        </PressScale>
      </View>
      {note ? (
        <Txt
          style={note.bad ? shared.error : { fontFamily: "Bold" }}
          accessibilityLiveRegion="assertive"
        >
          {note.text}
        </Txt>
      ) : null}
      {wall.holds.length ? (
        <Txt kind="soft">
          Being held now: {wall.holds.map((hold) => hold.itemName).join(", ")}.
        </Txt>
      ) : null}

      <Txt kind="strong">Items on your wall</Txt>
      {wall.items.length ? (
        wall.items.map((item) => (
          <ItemCard key={item.id} item={item} run={run} />
        ))
      ) : (
        <Txt kind="soft">Nothing yet. Add your first item below.</Txt>
      )}

      <Txt kind="strong">Add an item</Txt>
      <ItemForm
        saveLabel="Add to the wall"
        onSave={(input, media) =>
          run(async () => {
            const { id } = await api.addItem(wall.id, input);
            // The item is saved either way; a file that fails to send can be
            // added again from the item itself.
            if (media) await api.uploadItemMedia(id, media.uri, media.type);
          })
        }
      />
    </RiseIn>
  );
}

// For an account Coverdit has let manage a business's wall: add and change items,
// put up your own, and hand over what people have claimed.
export default function Manage() {
  const [walls, setWalls] = useState<ManagedWall[] | null>(null);
  const [pending, setPending] = useState<PendingBusiness[]>([]);
  const [failed, setFailed] = useState(false);

  const load = useCallback(
    () =>
      api
        .myWalls()
        .then((body) => {
          setWalls(body.walls);
          setPending(body.pending);
          setFailed(false);
        })
        .catch(() => setFailed(true)),
    [],
  );
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  return (
    <Screen form>
      <BackLink home="/account" />
      <Txt kind="h1">Your business</Txt>
      <NotificationsCard business />
      {failed && !walls ? (
        <Txt>We couldn't load your business. Check your connection.</Txt>
      ) : (
        <SkeletonHandoff loading={walls === null} rows={3} rowHeight={90}>
          {walls?.length || pending.length ? (
            <View style={{ gap: 28 }}>
              {pending.map((business) => (
                <Waiting key={business.id} business={business} reload={load} />
              ))}
              {walls?.map((wall) => (
                <WallPanel key={wall.id} wall={wall} reload={load} />
              ))}
            </View>
          ) : (
            <View style={{ gap: 14 }}>
              <Txt>
                This account has no business yet. Sign yours up here and it is
                linked to this account once Coverdit approves it.
              </Txt>
              <PressScale
                onPress={() => router.push("/business")}
                accessibilityRole="link"
                style={shared.solid}
              >
                <Txt kind="strong" style={{ color: colors.white }}>
                  Sign up your business
                </Txt>
              </PressScale>
            </View>
          )}
        </SkeletonHandoff>
      )}
    </Screen>
  );
}
