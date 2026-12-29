import {
  AccountSchema,
  AppConfigSchema,
  type CreateGiftRequest,
  CreateGiftResponseSchema,
  GiftsResponseSchema,
  MerchantsResponseSchema,
  type SignInInput,
  SignInResponseSchema,
} from "@coverdit/shared";

// The part of a zod schema used here.
interface Schema<T> {
  safeParse: (data: unknown) => { success: true; data: T } | { success: false };
}

export const API_URL =
  process.env.EXPO_PUBLIC_API_URL ??
  (__DEV__ ? "http://localhost:8787" : "https://api.coverdit.org");
const TIMEOUT_MS = 15_000;

export class ApiError extends Error {
  constructor(
    // 0 means the request never got an answer.
    readonly status: number,
    readonly code: string,
    // Which fields the API refused, such as "payments.minCents".
    readonly fields: string[] = [],
  ) {
    super(code);
  }
}

let sessionToken: string | null = null;
export function setSessionToken(token: string | null) {
  sessionToken = token;
}

export async function request<T>(
  schema: Schema<T> | null,
  path: string,
  options: {
    method?: string;
    body?: unknown;
    headers?: Record<string, string>;
    // Leave out to use the signed-in person's own session. Null sends none.
    token?: string | null;
  } = {},
): Promise<T> {
  const token = options.token === undefined ? sessionToken : options.token;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let response: Response;
  let data: unknown;
  try {
    response = await fetch(`${API_URL}${path}`, {
      method: options.method ?? (options.body ? "POST" : "GET"),
      headers: {
        ...(options.body ? { "content-type": "application/json" } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...options.headers,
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
    const { error: code, fields } = (data ?? {}) as {
      error?: unknown;
      fields?: unknown;
    };
    throw new ApiError(
      response.status,
      typeof code === "string" ? code : "failed",
      Array.isArray(fields) ? fields.map(String) : [],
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
  signIn: (body: SignInInput) =>
    request(SignInResponseSchema, "/auth/sign-in", { body }),
  me: () => request(AccountSchema, "/auth/me"),
  signOut: () => request<void>(null, "/auth/sign-out", { method: "POST" }),
  deleteAccount: () => request<void>(null, "/auth/me", { method: "DELETE" }),
  createGift: (body: CreateGiftRequest) =>
    request(CreateGiftResponseSchema, "/gifts", { body }),
  gifts: () => request(GiftsResponseSchema, "/gifts"),
};
