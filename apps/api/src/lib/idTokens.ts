import type { SignInRequest } from "@coverdit/shared";
import { type JWTVerifyGetKey, createRemoteJWKSet, jwtVerify } from "jose";
import type { Env } from "../env";
import { IOS_BUNDLE_ID } from "../routes/wellKnown";
import { sha256Hex } from "./passwords";

// Apple and Google sign each token with a key they publish at these addresses. jose
// fetches the keys when first needed and keeps them for later requests.
const appleKeys = createRemoteJWKSet(
  new URL("https://appleid.apple.com/auth/keys"),
);
const googleKeys = createRemoteJWKSet(
  new URL("https://www.googleapis.com/oauth2/v3/certs"),
);

export interface VerifiedIdentity {
  provider: "apple" | "google";
  subject: string;
  // Only set when the provider says the address is verified.
  email: string | null;
  // True when the provider runs that mailbox, so the person surely owns it. Only then
  // may a sign-in join an account that already has this email.
  ownsEmail: boolean;
  name: string | null;
}

export class InvalidIdToken extends Error {}

export async function verifyIdToken(
  env: Env,
  request: SignInRequest,
  keys: { apple: JWTVerifyGetKey; google: JWTVerifyGetKey } = {
    apple: appleKeys,
    google: googleKeys,
  },
): Promise<VerifiedIdentity> {
  const audience =
    request.provider === "apple"
      ? [IOS_BUNDLE_ID]
      : [env.GOOGLE_WEB_CLIENT_ID, env.GOOGLE_IOS_CLIENT_ID].filter(
          (id): id is string => Boolean(id),
        );
  // An empty list would mean "any app's token will do".
  if (audience.length === 0) throw new InvalidIdToken("not_configured");

  const { payload } = await jwtVerify(request.idToken, keys[request.provider], {
    issuer:
      request.provider === "apple"
        ? "https://appleid.apple.com"
        : ["https://accounts.google.com", "accounts.google.com"],
    audience,
    algorithms: ["RS256"],
  }).catch((err: unknown) => {
    const code = (err as { code?: string }).code ?? "";
    // A bad token is the caller's problem. Failing to fetch the keys is ours.
    if (code.startsWith("ERR_JW") && code !== "ERR_JWKS_TIMEOUT") {
      throw new InvalidIdToken(code);
    }
    throw err;
  });

  if (!payload.sub) throw new InvalidIdToken("no_subject");
  if (
    request.provider === "apple" &&
    payload.nonce !== (await sha256Hex(request.nonce))
  ) {
    throw new InvalidIdToken("nonce");
  }

  // Apple has sent this as the text "true" as well as the value true.
  const verified =
    payload.email_verified === true || payload.email_verified === "true";
  const email =
    verified && typeof payload.email === "string"
      ? payload.email.toLowerCase()
      : null;
  return {
    provider: request.provider,
    subject: payload.sub,
    email,
    ownsEmail:
      email !== null &&
      (request.provider === "apple" ||
        email.endsWith("@gmail.com") ||
        typeof payload.hd === "string"),
    name:
      request.provider === "apple"
        ? (request.name ?? null)
        : typeof payload.name === "string"
          ? payload.name.slice(0, 120)
          : null,
  };
}
