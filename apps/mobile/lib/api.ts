import {
  type AccountChoices,
  AccountSchema,
  AddressSuggestResponseSchema,
  AppConfigSchema,
  type ApprovalMode,
  type BusinessRole,
  type CreateGiftRequest,
  CreateGiftResponseSchema,
  FeedResponseSchema,
  GUEST_HEADER,
  GiftCitiesResponseSchema,
  GiftsResponseSchema,
  GivePlacesResponseSchema,
  type HoldResponse,
  ItemInterestResponseSchema,
  ManagedWallsResponseSchema,
  MerchantsResponseSchema,
  PayoutLinkResponseSchema,
  PickedUpResponseSchema,
  type Pickup,
  type PushTokenInput,
  type RedeemInviteRequest,
  RedeemTicketResponseSchema,
  type SignInInput,
  SignInResponseSchema,
  SignupPrefillResponseSchema,
  SignupPrefillStatusSchema,
  type SignupRequest,
  SignupResponseSchema,
  type StaffAddInput,
  StaffAddResponseSchema,
  StaffResponseSchema,
  type SuggestBusinessRequest,
  SuggestBusinessResponseSchema,
  type ThanksInput,
  TicketSchema,
  TicketsResponseSchema,
  WallItemCreatedSchema,
  type WallItemInput,
  WallPaymentsResponseSchema,
  WallResponseSchema,
  WantedPlacesResponseSchema,
} from "@coverdit/shared";
import { DEMO, demoApi } from "./demo";

// The part of a zod schema used here.
interface Schema<T> {
  safeParse: (data: unknown) => { success: true; data: T } | { success: false };
}

const API_URL =
  process.env.EXPO_PUBLIC_API_URL ??
  (__DEV__ ? "http://localhost:8787" : "https://api.coverdit.org");
const TIMEOUT_MS = 15_000;
// A video on a slow connection needs far longer than a normal request.
const UPLOAD_TIMEOUT_MS = 180_000;

// The full address of a photo or video the API names by path.
export const mediaUrl = (path: string) => `${API_URL}${path}`;

// Sends a file from the phone: an item's photo or video, or a business's logo.
async function upload(path: string, uri: string, type: string) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPLOAD_TIMEOUT_MS);
  let response: Response;
  let data: unknown;
  try {
    const file = await (await fetch(uri)).blob();
    response = await fetch(`${API_URL}${path}`, {
      method: "PUT",
      headers: {
        "content-type": type,
        ...(sessionToken ? { authorization: `Bearer ${sessionToken}` } : {}),
      },
      body: file,
      signal: controller.signal,
    });
    data = await response.json().catch(() => null);
  } catch {
    throw new ApiError(0, "unreachable");
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok) {
    const code = (data as { error?: unknown } | null)?.error;
    throw new ApiError(
      response.status,
      typeof code === "string" ? code : "failed",
    );
  }
  return data;
}

export class ApiError extends Error {
  constructor(
    // 0 means the request never got an answer.
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

let sessionToken: string | null = null;
// A picture only the signed-in person may see, for the app's image component.
export const privateImage = (path: string) => ({
  uri: `${API_URL}${path}`,
  headers: { authorization: `Bearer ${sessionToken ?? ""}` },
});

export function setSessionToken(token: string | null) {
  sessionToken = token;
}

// Someone claiming without an account is known by a long random value kept on
// this phone. It is sent only while nobody is signed in.
let guestToken: string | null = null;
export function setGuestToken(token: string | null) {
  guestToken = token;
}

async function request<T>(
  schema: Schema<T> | null,
  path: string,
  options: { method?: string; body?: unknown } = {},
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let response: Response;
  let data: unknown;
  try {
    response = await fetch(`${API_URL}${path}`, {
      method: options.method ?? (options.body ? "POST" : "GET"),
      headers: {
        ...(options.body ? { "content-type": "application/json" } : {}),
        ...(sessionToken
          ? { authorization: `Bearer ${sessionToken}` }
          : guestToken
            ? { [GUEST_HEADER]: guestToken }
            : {}),
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });
    data = await response.json().catch(() => null);
  } catch {
    throw new ApiError(0, "unreachable");
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok) {
    const code = (data as { error?: unknown } | null)?.error;
    throw new ApiError(
      response.status,
      typeof code === "string" ? code : "failed",
    );
  }
  if (!schema) return undefined as T;
  const parsed = schema.safeParse(data);
  if (!parsed.success) throw new ApiError(response.status, "unexpected_answer");
  return parsed.data;
}

const live = {
  config: () => request(AppConfigSchema, "/app-config"),
  merchants: () => request(MerchantsResponseSchema, "/merchants"),
  givePlaces: () => request(GivePlacesResponseSchema, "/give/places"),
  wanted: () => request(WantedPlacesResponseSchema, "/give/wanted"),
  want: (id: string) =>
    request<void>(null, `/give/wanted/${id}`, { method: "POST" }),
  unwant: (id: string) =>
    request<void>(null, `/give/wanted/${id}`, { method: "DELETE" }),
  // Tells the Coverdit team about a business that should be on Coverdit.
  suggestBusiness: (body: SuggestBusinessRequest) =>
    request(SuggestBusinessResponseSchema, "/suggestions", { body }),
  // Sends the sign-up link, once, to an address the business gave.
  emailInvite: (suggestionId: string, email: string) =>
    request<void>(null, `/suggestions/${suggestionId}/email`, {
      body: { email },
    }),
  suggestAddress: (query: string) =>
    request(
      AddressSuggestResponseSchema,
      `/address-suggest?q=${encodeURIComponent(query)}`,
    ),
  signup: (body: SignupRequest) =>
    request(SignupResponseSchema, "/signups", { body }),
  signupPrefillStatus: () =>
    request(SignupPrefillStatusSchema, "/signup-prefill"),
  signupPrefill: (url: string) =>
    request(SignupPrefillResponseSchema, "/signup-prefill", { body: { url } }),
  signIn: (body: SignInInput) =>
    request(SignInResponseSchema, "/auth/sign-in", { body }),
  redeemInvite: (body: RedeemInviteRequest) =>
    request(SignInResponseSchema, "/auth/invite", { body }),
  me: () => request(AccountSchema, "/auth/me"),
  // The person's own choices, such as being named on their gifts in the feed.
  setChoices: (body: AccountChoices) =>
    request(AccountSchema, "/auth/me", { method: "PUT", body }),
  // The person's picture: a photo, or a short video that loops silently.
  // Answers with the account as it now is, so nothing has to be asked again.
  setAvatar: async (uri: string, type: string) =>
    AccountSchema.parse(await upload("/auth/me/avatar", uri, type)),
  removeAvatar: () =>
    request(AccountSchema, "/auth/me/avatar", { method: "DELETE" }),
  // Who covered what and where, newest first, for one city or everywhere.
  feed: (area: string | null) =>
    request(
      FeedResponseSchema,
      area ? `/feed/latest?area=${encodeURIComponent(area)}` : "/feed/latest",
    ),
  signOut: () => request<void>(null, "/auth/sign-out", { method: "POST" }),
  deleteAccount: () => request<void>(null, "/auth/me", { method: "DELETE" }),
  createGift: (body: CreateGiftRequest) =>
    request(CreateGiftResponseSchema, "/gifts", { body }),
  gifts: () => request(GiftsResponseSchema, "/gifts"),
  // The cities a gift not tied to one place can be given to.
  giveCities: () => request(GiftCitiesResponseSchema, "/give/cities"),
  // Walls: what a place has waiting, claiming one, and the tickets a person holds.
  wall: (id: string) => request(WallResponseSchema, `/merchants/${id}/wall`),
  // "I'd cover this" about an item with no price yet, and taking it back.
  wantItem: (itemId: string) =>
    request(ItemInterestResponseSchema, `/wall/items/${itemId}/interest`, {
      method: "POST",
    }),
  unwantItem: (itemId: string) =>
    request(ItemInterestResponseSchema, `/wall/items/${itemId}/interest`, {
      method: "DELETE",
    }),
  claim: (itemId: string) =>
    request(TicketSchema, `/wall/items/${itemId}/claim`, { method: "POST" }),
  tickets: () => request(TicketsResponseSchema, "/tickets"),
  // When the person will collect what they hold, so the business can plan.
  setPickupTime: (ticketId: string, pickupAt: string) =>
    request(TicketSchema, `/tickets/${ticketId}/pickup-time`, {
      method: "PUT",
      body: { pickupAt },
    }),
  // Says yes to the change a business suggested: another time or item.
  acceptOffer: (ticketId: string) =>
    request(TicketSchema, `/tickets/${ticketId}/offer`, { method: "POST" }),
  // What they picked up lately, and a ready-made thank-you for one of them.
  pickedUp: () => request(PickedUpResponseSchema, "/tickets/picked-up"),
  sayThanks: (ticketId: string, body: ThanksInput) =>
    request<void>(null, `/tickets/${ticketId}/thanks`, {
      method: "POST",
      body,
    }),
  giveBack: (ticketId: string) =>
    request<void>(null, `/tickets/${ticketId}`, { method: "DELETE" }),
  // For an account an admin has let manage a business's wall.
  myWalls: () => request(ManagedWallsResponseSchema, "/business"),
  // Where this phone's notifications go, once the person turns them on.
  savePushToken: (body: PushTokenInput) =>
    request<void>(null, "/push/token", { method: "PUT", body }),
  removePushToken: (token: string) =>
    request<void>(null, "/push/token", { method: "DELETE", body: { token } }),
  addItem: (wallId: string, body: WallItemInput) =>
    request(WallItemCreatedSchema, `/business/walls/${wallId}/items`, { body }),
  saveItem: (itemId: string, body: WallItemInput) =>
    request<void>(null, `/business/items/${itemId}`, { method: "PUT", body }),
  removeItem: (itemId: string) =>
    request<void>(null, `/business/items/${itemId}`, { method: "DELETE" }),
  uploadItemMedia: (itemId: string, uri: string, type: string) =>
    upload(`/business/items/${itemId}/media`, uri, type),
  uploadLogo: (wallId: string, uri: string, type: string) =>
    upload(`/business/walls/${wallId}/logo`, uri, type),
  removeLogo: (wallId: string) =>
    request<void>(null, `/business/walls/${wallId}/logo`, { method: "DELETE" }),
  removeItemMedia: (itemId: string) =>
    request<void>(null, `/business/items/${itemId}/media`, {
      method: "DELETE",
    }),
  setStock: (itemId: string, count: number) =>
    request<void>(null, `/business/items/${itemId}/stock`, {
      method: "PUT",
      body: { count },
    }),
  savePickup: (wallId: string, body: Pickup) =>
    request<void>(null, `/business/walls/${wallId}/pickup`, {
      method: "PUT",
      body,
    }),
  saveStoreNumber: (wallId: string, storeNumber: string | null) =>
    request<void>(null, `/business/walls/${wallId}/store-number`, {
      method: "PUT",
      body: { storeNumber },
    }),
  clearPickup: (wallId: string) =>
    request<void>(null, `/business/walls/${wallId}/pickup`, {
      method: "DELETE",
    }),
  // The team, for a business's admins.
  team: (wallId: string) =>
    request(StaffResponseSchema, `/business/walls/${wallId}/team`),
  addToTeam: (wallId: string, body: StaffAddInput) =>
    request(StaffAddResponseSchema, `/business/walls/${wallId}/team`, { body }),
  setTeamRole: (wallId: string, userId: string, role: BusinessRole) =>
    request(StaffResponseSchema, `/business/walls/${wallId}/team/${userId}`, {
      method: "PUT",
      body: { role },
    }),
  removeFromTeam: (wallId: string, userId: string) =>
    request(StaffResponseSchema, `/business/walls/${wallId}/team/${userId}`, {
      method: "DELETE",
    }),
  cancelTeamInvite: (wallId: string, inviteId: string) =>
    request(
      StaffResponseSchema,
      `/business/walls/${wallId}/invites/${inviteId}`,
      { method: "DELETE" },
    ),
  // The money side, for a business's admins.
  payments: (wallId: string) =>
    request(WallPaymentsResponseSchema, `/business/walls/${wallId}/payments`),
  payoutLink: (wallId: string) =>
    request(
      PayoutLinkResponseSchema,
      `/business/walls/${wallId}/payout-account`,
      { body: {} },
    ),
  disconnectPayouts: (wallId: string) =>
    request<void>(null, `/business/walls/${wallId}/payout-account`, {
      method: "DELETE",
    }),
  // A business's answer to a claim, and whether it confirms each one itself.
  answerHold: (wallId: string, unitId: string, body: HoldResponse) =>
    request<void>(null, `/business/walls/${wallId}/holds/${unitId}`, { body }),
  setApproval: (wallId: string, mode: ApprovalMode) =>
    request<void>(null, `/business/walls/${wallId}/approval`, {
      method: "PUT",
      body: { mode },
    }),
  handOver: (wallId: string, code: string) =>
    request(RedeemTicketResponseSchema, `/business/walls/${wallId}/redeem`, {
      body: { code },
    }),
};

// Sample content for App Store screenshots replaces every call. See lib/demo.ts.
export const api: typeof live = DEMO ? demoApi : live;
