import {
  AccountSchema,
  AddressSuggestResponseSchema,
  AppConfigSchema,
  type CreateGiftRequest,
  CreateGiftResponseSchema,
  GiftsResponseSchema,
  MerchantsResponseSchema,
  type SignInInput,
  SignInResponseSchema,
  type SignupRequest,
  SignupResponseSchema,
} from "@coverdit/shared";

// The part of a zod schema used here.
interface Schema<T> {
  safeParse: (data: unknown) => { success: true; data: T } | { success: false };
}

const API_URL =
  process.env.EXPO_PUBLIC_API_URL ??
  (__DEV__ ? "http://localhost:8787" : "https://api.coverdit.org");
const TIMEOUT_MS = 15_000;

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
export function setSessionToken(token: string | null) {
  sessionToken = token;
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
        ...(sessionToken ? { authorization: `Bearer ${sessionToken}` } : {}),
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

export const api = {
  config: () => request(AppConfigSchema, "/app-config"),
  merchants: () => request(MerchantsResponseSchema, "/merchants"),
  suggestAddress: (query: string) =>
    request(
      AddressSuggestResponseSchema,
      `/address-suggest?q=${encodeURIComponent(query)}`,
    ),
  signup: (body: SignupRequest) =>
    request(SignupResponseSchema, "/signups", { body }),
  signIn: (body: SignInInput) =>
    request(SignInResponseSchema, "/auth/sign-in", { body }),
  me: () => request(AccountSchema, "/auth/me"),
  signOut: () => request<void>(null, "/auth/sign-out", { method: "POST" }),
  deleteAccount: () => request<void>(null, "/auth/me", { method: "DELETE" }),
  createGift: (body: CreateGiftRequest) =>
    request(CreateGiftResponseSchema, "/gifts", { body }),
  gifts: () => request(GiftsResponseSchema, "/gifts"),
};
