import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_APP_SETTINGS, giftTotals } from "@coverdit/shared";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "./db/schema";

const pg = new PGlite();
const db = drizzle(pg, { schema });
vi.mock("./db/client", () => ({ getDb: () => db }));
vi.mock("./lib/geocode", () => ({ geocode: async () => null }));

// Our own signing key stands in for Apple's and Google's. Signatures, issuers,
// audiences and expiry are still checked for real.
const { publicKey, privateKey } = await generateKeyPair("RS256");
const jwks = createLocalJWKSet({
  keys: [{ ...(await exportJWK(publicKey)), kid: "k", alg: "RS256" }],
});
vi.mock("jose", async (original) => ({
  ...(await original<typeof import("jose")>()),
  createRemoteJWKSet:
    () =>
    (...args: Parameters<typeof jwks>) =>
      jwks(...args),
}));

// Stripe is replaced; what matters is what we ask it for.
const createIntent = vi.fn();
let webhookEvent: unknown;
vi.mock("stripe", () => ({
  default: class {
    static createFetchHttpClient() {}
    static createSubtleCryptoProvider() {}
    paymentIntents = { create: createIntent };
    webhooks = { constructEventAsync: async () => webhookEvent };
  },
}));

const { app } = await import("./index");
const { sha256Hex } = await import("./lib/passwords");

const env = {
  DATABASE_URL: "unused",
  STRIPE_SECRET_KEY: "sk_test_x",
  STRIPE_PUBLISHABLE_KEY: "pk_test_x",
  STRIPE_WEBHOOK_SECRET: "unused",
  GOOGLE_WEB_CLIENT_ID: "web.apps.googleusercontent.com",
  ASSETS: { fetch: async () => new Response("no file", { status: 404 }) },
};

function call(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    token?: string;
    headers?: Record<string, string>;
  } = {},
  overrides: Record<string, unknown> = {},
) {
  return app.request(
    path,
    {
      method: options.method ?? (options.body ? "POST" : "GET"),
      headers: {
        "content-type": "application/json",
        ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
        ...options.headers,
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
    },
    { ...env, ...overrides },
  );
}

const NONCE = "a-nonce-that-is-long-enough";

async function appleToken(
  claims: Record<string, unknown> = {},
  { issuer = "https://appleid.apple.com", audience = "com.coverdit.app" } = {},
) {
  return new SignJWT({
    sub: "apple-1",
    email: "ada@example.org",
    email_verified: "true",
    nonce: await sha256Hex(NONCE),
    ...claims,
  })
    .setProtectedHeader({ alg: "RS256", kid: "k" })
    .setIssuer(issuer)
    .setAudience(audience)
    .setIssuedAt()
    .setExpirationTime((claims.exp as number) ?? "5m")
    .sign(privateKey);
}

const googleToken = (claims: Record<string, unknown>) =>
  new SignJWT({ email_verified: true, ...claims })
    .setProtectedHeader({ alg: "RS256", kid: "k" })
    .setIssuer("https://accounts.google.com")
    .setAudience(env.GOOGLE_WEB_CLIENT_ID)
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(privateKey);

const apple = async (idToken: string, nonce = NONCE) =>
  call("/auth/sign-in", {
    body: { provider: "apple", idToken, nonce, name: "Ada" },
  });
const google = async (claims: Record<string, unknown>) =>
  call("/auth/sign-in", {
    body: { provider: "google", idToken: await googleToken(claims) },
  });

async function signIn(): Promise<string> {
  const response = await apple(await appleToken());
  return ((await response.json()) as { token: string }).token;
}

async function turnOnPayments() {
  await db.insert(schema.settings).values({
    key: "app",
    value: {
      ...DEFAULT_APP_SETTINGS,
      payments: { ...DEFAULT_APP_SETTINGS.payments, enabled: true },
    },
  });
}

beforeAll(async () => {
  const folder = join(import.meta.dirname, "../drizzle");
  for (const file of readdirSync(folder)
    .filter((f) => f.endsWith(".sql"))
    .sort()) {
    await pg.exec(readFileSync(join(folder, file), "utf8"));
  }
});

beforeEach(async () => {
  await db.delete(schema.gifts);
  await db.delete(schema.users);
  await db.delete(schema.settings);
  await db.delete(schema.stripeEvents);
  createIntent.mockReset();
  createIntent.mockResolvedValue({ id: "pi_1", client_secret: "pi_1_secret" });
});

describe("app config", () => {
  it("sends defaults with payments off", async () => {
    const response = await call(
      "/app-config",
      {},
      { GOOGLE_WEB_CLIENT_ID: "" },
    );
    expect(await response.json()).toEqual({
      settings: DEFAULT_APP_SETTINGS,
      stripePublishableKey: "pk_test_x",
      googleWebClientId: null,
      googleIosClientId: null,
      brandLogoUrl: null,
    });
    expect(DEFAULT_APP_SETTINGS.payments.enabled).toBe(false);
  });

  it("fills in settings saved before a field existed", async () => {
    await db
      .insert(schema.settings)
      .values({ key: "app", value: { motion: { speed: 1.5 } } });
    const body = (await (await call("/app-config")).json()) as {
      settings: typeof DEFAULT_APP_SETTINGS;
    };
    expect(body.settings.motion).toEqual({
      enabled: true,
      speed: 1.5,
      haptics: true,
      webEnabled: true,
      style: "standard",
      holdToCreate: true,
      heart: true,
      pulse: true,
      grow: true,
    });
    expect(body.settings.payments).toEqual(DEFAULT_APP_SETTINGS.payments);
  });

  it("cannot be read or changed through the admin API when signed out", async () => {
    expect((await call("/admin/api/app-settings")).status).toBe(401);
    expect(
      (
        await call("/admin/api/app-settings", {
          method: "PUT",
          body: DEFAULT_APP_SETTINGS,
        })
      ).status,
    ).toBe(401);
  });
});

describe("sign-in", () => {
  it("makes an account once and finds it again", async () => {
    const first = await apple(await appleToken());
    expect(first.status).toBe(200);
    const a = (await first.json()) as {
      token: string;
      account: { id: string; name: string };
    };
    expect(a.account.name).toBe("Ada");

    // Apple leaves the email out later on; the subject is what counts.
    const b = (await (
      await apple(await appleToken({ email: undefined }))
    ).json()) as typeof a;
    expect(b.account.id).toBe(a.account.id);
    expect(b.token).not.toBe(a.token);
    expect((await call("/auth/me", { token: a.token })).status).toBe(200);
  });

  it("refuses tokens meant for another app, expired, unsigned by the provider or replayed", async () => {
    expect(
      (await apple(await appleToken({}, { audience: "com.other.app" }))).status,
    ).toBe(401);
    expect(
      (await apple(await appleToken({}, { issuer: "https://evil.example" })))
        .status,
    ).toBe(401);
    expect(
      (
        await apple(
          await appleToken({ exp: Math.floor(Date.now() / 1000) - 600 }),
        )
      ).status,
    ).toBe(401);
    expect(
      (await apple(await appleToken(), "another-nonce-entirely")).status,
    ).toBe(401);
    expect((await apple(`${await appleToken()}x`)).status).toBe(401);
    expect(await db.select().from(schema.users)).toHaveLength(0);
  });

  it("refuses Google when no client id is set", async () => {
    const response = await call(
      "/auth/sign-in",
      {
        body: {
          provider: "google",
          idToken: await googleToken({ sub: "g", email: "a@gmail.com" }),
        },
      },
      { GOOGLE_WEB_CLIENT_ID: "" },
    );
    expect(response.status).toBe(401);
  });

  it("joins accounts only when the provider runs the mailbox", async () => {
    await signIn();
    // Google vouches for gmail.com and Workspace domains, not for this one.
    const other = await google({ sub: "g1", email: "ada@example.org" });
    expect(other.status).toBe(409);
    const workspace = await google({
      sub: "g2",
      email: "ada@example.org",
      hd: "example.org",
    });
    expect(workspace.status).toBe(200);
    expect(await db.select().from(schema.users)).toHaveLength(1);
  });

  it("needs a verified email for a new account", async () => {
    const response = await google({
      sub: "g3",
      email: "x@gmail.com",
      email_verified: false,
    });
    expect(response.status).toBe(409);
  });

  it("ends a session on sign-out, and everything on delete", async () => {
    const one = await signIn();
    const two = await signIn();
    await call("/auth/sign-out", { method: "POST", token: one });
    expect((await call("/auth/me", { token: one })).status).toBe(401);
    expect(
      (await call("/auth/me", { method: "DELETE", token: two })).status,
    ).toBe(200);
    expect((await call("/auth/me", { token: two })).status).toBe(401);
    expect(await db.select().from(schema.userIdentities)).toHaveLength(0);
  });
});

const withPassword = (body: Record<string, unknown>) =>
  call("/auth/sign-in", {
    body: {
      provider: "password",
      email: "Ada@Example.org",
      password: "correct horse",
      ...body,
    },
  });

describe("email and password", () => {
  it("makes an account, signs in again, and stores no password", async () => {
    const made = await withPassword({ create: true, name: "Ada" });
    expect(made.status).toBe(200);
    const a = (await made.json()) as {
      token: string;
      account: { id: string; email: string };
    };
    expect(a.account.email).toBe("ada@example.org");
    expect((await call("/auth/me", { token: a.token })).status).toBe(200);

    const again = await withPassword({});
    expect(again.status).toBe(200);
    expect(((await again.json()) as typeof a).account.id).toBe(a.account.id);

    const [row] = await db.select().from(schema.userPasswords);
    expect(JSON.stringify(row)).not.toContain("correct horse");
  });

  it("gives one answer for a wrong password and an unknown email", async () => {
    await withPassword({ create: true });
    const wrong = await withPassword({ password: "wrong horse" });
    const unknown = await withPassword({ email: "nobody@example.org" });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(await wrong.json()).toEqual(await unknown.json());
  });

  it("refuses a short password and a second account for one email", async () => {
    expect(
      (await withPassword({ create: true, password: "short" })).status,
    ).toBe(400);
    await withPassword({ create: true });
    const second = await withPassword({
      create: true,
      password: "another one",
    });
    expect(second.status).toBe(409);
    // The first password still works, and the second never does.
    expect((await withPassword({})).status).toBe(200);
    expect((await withPassword({ password: "another one" })).status).toBe(401);
  });

  it("does not add a password to an account made with Apple", async () => {
    await signIn();
    expect((await withPassword({ create: true })).status).toBe(409);
    expect((await withPassword({})).status).toBe(401);
    expect(await db.select().from(schema.userPasswords)).toHaveLength(0);
  });

  it("locks after five wrong tries, even for the right password", async () => {
    await withPassword({ create: true });
    for (let i = 0; i < 5; i++) {
      expect((await withPassword({ password: "wrong horse" })).status).toBe(
        401,
      );
    }
    expect((await withPassword({})).status).toBe(401);
    await db.update(schema.userPasswords).set({ lockedUntil: null });
    expect((await withPassword({})).status).toBe(200);
  });

  it("drops an unchecked password when the mailbox's owner signs in with Apple", async () => {
    const stranger = (await (await withPassword({ create: true })).json()) as {
      token: string;
    };
    const owner = await apple(await appleToken());
    expect(owner.status).toBe(200);
    expect((await call("/auth/me", { token: stranger.token })).status).toBe(
      401,
    );
    expect((await withPassword({})).status).toBe(401);
    expect(await db.select().from(schema.users)).toHaveLength(1);
  });

  it("emails a link to choose a new password, which works once and signs every phone out", async () => {
    const mail: { to: string; text: string }[] = [];
    const EMAIL = {
      send: async (message: { to: string; text: string }) => {
        mail.push(message);
      },
    };
    const forgot = (email: string, overrides = {}) =>
      call("/auth/forgot", { body: { email } }, { EMAIL, ...overrides });
    const reset = (token: string, password: string) =>
      call("/auth/reset", { body: { token, password } });
    const made = (await (
      await withPassword({ create: true, name: "Ada" })
    ).json()) as { token: string; account: { id: string } };

    // Nothing can be sent with no email service.
    expect(
      (await call("/auth/forgot", { body: { email: "ada@example.org" } }))
        .status,
    ).toBe(503);
    expect((await forgot("not an email")).status).toBe(400);
    // The same answer for an address nobody has, and nothing is sent.
    const nobody = await forgot("nobody@example.org");
    expect(nobody.status).toBe(200);
    expect(await nobody.json()).toEqual({ ok: true });
    expect(mail).toHaveLength(0);

    const asked = await forgot("Ada@Example.org");
    expect(await asked.json()).toEqual({ ok: true });
    expect(mail).toHaveLength(1);
    expect(mail[0]?.to).toBe("ada@example.org");
    const link = /https:\/\/coverdit\.org\/reset\?t=([\w-]+)/.exec(
      mail[0]?.text ?? "",
    );
    const token = link?.[1] ?? "";
    expect(token.length).toBeGreaterThan(30);
    // Only a hash of the link is kept.
    const [kept] = await db.select().from(schema.passwordResets);
    expect(JSON.stringify(kept)).not.toContain(token);

    // A made-up link and a short password change nothing.
    expect((await reset("x".repeat(43), "a new password")).status).toBe(401);
    expect((await reset(token, "short")).status).toBe(400);
    expect((await withPassword({})).status).toBe(200);

    const done = await reset(token, "a new password");
    expect(done.status).toBe(200);
    const fresh = (await done.json()) as {
      token: string;
      account: { id: string };
    };
    expect(fresh.account.id).toBe(made.account.id);
    expect((await call("/auth/me", { token: fresh.token })).status).toBe(200);
    // The old sign-in and the old password are gone; the new one works.
    expect((await call("/auth/me", { token: made.token })).status).toBe(401);
    expect((await withPassword({})).status).toBe(401);
    expect((await withPassword({ password: "a new password" })).status).toBe(
      200,
    );
    // The link works once.
    expect((await reset(token, "another password")).status).toBe(401);
    const [row] = await db.select().from(schema.userPasswords);
    expect(JSON.stringify(row)).not.toContain("a new password");

    // A link that is too old does not work.
    await forgot("ada@example.org");
    const old = /reset\?t=([\w-]+)/.exec(mail[1]?.text ?? "")?.[1] ?? "";
    await db
      .update(schema.passwordResets)
      .set({ expiresAt: new Date(Date.now() - 1000) });
    expect((await reset(old, "another password")).status).toBe(401);

    // A few a day for one account, however often it is asked.
    await forgot("ada@example.org");
    await forgot("ada@example.org");
    expect(mail).toHaveLength(3);

    // The admin's switch.
    await db.insert(schema.settings).values({
      key: "app",
      value: { signIn: { passwordResetEnabled: false } },
    });
    expect((await forgot("ada@example.org")).status).toBe(503);
  });

  it("sends no link to an account that signs in with Apple", async () => {
    const mail: unknown[] = [];
    const EMAIL = { send: async (message: unknown) => void mail.push(message) };
    expect((await apple(await appleToken())).status).toBe(200);
    const [user] = await db.select().from(schema.users);
    const asked = await call(
      "/auth/forgot",
      { body: { email: user?.email } },
      { EMAIL },
    );
    expect(await asked.json()).toEqual({ ok: true });
    expect(mail).toHaveLength(0);
    expect(await db.select().from(schema.passwordResets)).toHaveLength(0);
  });
});

describe("an account an admin has hidden", () => {
  it("cannot use its session or sign in again, with Apple or a password", async () => {
    const token = await signIn();
    await db.update(schema.users).set({ hiddenAt: new Date() });
    expect((await call("/auth/me", { token })).status).toBe(401);
    const again = await apple(await appleToken());
    expect(again.status).toBe(403);
    expect(await again.json()).toEqual({ error: "account_hidden" });

    await db.delete(schema.users);
    await withPassword({ create: true });
    await db.update(schema.users).set({ hiddenAt: new Date() });
    expect((await withPassword({})).status).toBe(403);
    // A wrong password still gets the usual answer, so nothing leaks.
    expect((await withPassword({ password: "wrong horse" })).status).toBe(401);
    expect((await withPassword({ create: true })).status).toBe(409);

    await db.update(schema.users).set({ hiddenAt: null });
    expect((await withPassword({})).status).toBe(200);
  });
});

describe("gifts", () => {
  const body = {
    requestId: "11111111-1111-4111-8111-111111111111",
    giftCents: 2550,
    tipPercent: 10,
  };

  it("needs a signed-in person and payments switched on", async () => {
    expect((await call("/gifts", { body })).status).toBe(401);
    const token = await signIn();
    expect((await call("/gifts", { body, token })).status).toBe(503);
    await turnOnPayments();
    const mixed = await call(
      "/gifts",
      { body, token },
      { STRIPE_PUBLISHABLE_KEY: "pk_live_x" },
    );
    expect(mixed.status).toBe(503);
    expect(createIntent).not.toHaveBeenCalled();
  });

  it("works out the total itself and charges exactly that", async () => {
    await turnOnPayments();
    const token = await signIn();
    const response = await call("/gifts", { body, token });
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({
      clientSecret: "pi_1_secret",
      giftCents: 2550,
      tipCents: 255,
      // The processing fee every giver pays.
      feeCents: 115,
      totalCents: 2920,
    });
    expect(createIntent.mock.calls[0]?.[0]).toMatchObject({
      amount: 2920,
      currency: "usd",
    });
  });

  it("adds the processing fee only when the giver was shown it", async () => {
    await turnOnPayments();
    const token = await signIn();
    const settings = async (payments: object) => {
      const value = {
        ...DEFAULT_APP_SETTINGS,
        payments: {
          ...DEFAULT_APP_SETTINGS.payments,
          enabled: true,
          ...payments,
        },
      };
      await db
        .insert(schema.settings)
        .values({ key: "app", value })
        .onConflictDoUpdate({ target: schema.settings.key, set: { value } });
    };
    let made = 0;
    createIntent.mockImplementation(async () => {
      made += 1;
      return { id: `pi_fee_${made}`, client_secret: `pi_fee_${made}_secret` };
    });
    const give = async (extra: object) => {
      const response = await call("/gifts", {
        body: { ...body, requestId: crypto.randomUUID(), ...extra },
        token,
      });
      return (await response.json()) as {
        feeCents: number;
        totalCents: number;
      };
    };
    // The fee is what the card company takes, 2.9% of the whole charge plus 30
    // cents, so that the gift and the extra are what is left. Whatever is
    // given, what is left is never short and never more than a cent over.
    const card = { percent: 2.9, fixedCents: 30 };
    expect(giftTotals(1000, 0, card)).toMatchObject({
      feeCents: 61,
      totalCents: 1061,
    });
    for (const gift of [100, 951, 1000, 1010, 2550, 9999, 50_000]) {
      for (const tip of [0, 5, 15]) {
        const t = giftTotals(gift, tip, card);
        const taken = Math.round(t.totalCents * 0.029) + 30;
        const left = t.totalCents - taken - t.giftCents - t.tipCents;
        expect(left).toBeGreaterThanOrEqual(0);
        expect(left).toBeLessThanOrEqual(1);
      }
    }
    expect(giftTotals(1000, 10)).toMatchObject({ feeCents: 0 });

    // Every giver pays it unless an admin makes it a choice, whatever the
    // request says. 2550 + 255 = 2805 kept, so 2920 charged.
    for (const extra of [{ coverFee: false }, {}]) {
      expect(await give(extra)).toMatchObject({
        feeCents: 115,
        totalCents: 2920,
      });
    }
    await settings({ feeOptional: true });
    expect(await give({ coverFee: true })).toMatchObject({
      feeCents: 115,
      totalCents: 2920,
    });
    expect(createIntent.mock.calls.at(-1)?.[0]).toMatchObject({ amount: 2920 });
    // Taken off by the giver, or an app from before the fee: none.
    expect(await give({ coverFee: false })).toMatchObject({
      feeCents: 0,
      totalCents: 2805,
    });
    expect(await give({})).toMatchObject({ feeCents: 0, totalCents: 2805 });

    // An admin's rate, and a fee the giver may not take off.
    await settings({ feePercent: 3.5, feeFixedCents: 50, feeOptional: false });
    expect(await give({ coverFee: false })).toMatchObject({ feeCents: 154 });
    expect(await give({})).toMatchObject({ feeCents: 154 });
    await settings({ feeEnabled: false });
    expect(await give({ coverFee: true })).toMatchObject({ feeCents: 0 });
  });

  it("refuses amounts outside the admin's limits", async () => {
    await turnOnPayments();
    const token = await signIn();
    for (const change of [
      { giftCents: 99 },
      { giftCents: 50_001 },
      { tipPercent: 7 },
    ]) {
      const response = await call("/gifts", {
        body: { ...body, ...change },
        token,
      });
      expect(response.status).toBe(422);
    }
    for (const giftCents of [10.5, -100]) {
      const response = await call("/gifts", {
        body: { ...body, giftCents },
        token,
      });
      expect(response.status).toBe(400);
    }
    expect(createIntent).not.toHaveBeenCalled();
  });

  it("treats a retry as the same gift, and a changed amount as a mistake", async () => {
    await turnOnPayments();
    const token = await signIn();
    await call("/gifts", { body, token });
    await call("/gifts", { body, token });
    expect(await db.select().from(schema.gifts)).toHaveLength(1);
    expect(createIntent.mock.calls[0]?.[1]).toEqual(
      createIntent.mock.calls[1]?.[1],
    );
    const changed = await call("/gifts", {
      body: { ...body, giftCents: 9900 },
      token,
    });
    expect(changed.status).toBe(409);
  });

  it("is paid only when Stripe says so, and can be refunded", async () => {
    await turnOnPayments();
    const token = await signIn();
    const { giftId } = (await (
      await call("/gifts", { body, token })
    ).json()) as { giftId: string };
    const list = async () =>
      ((await (await call("/gifts", { token })).json()) as { gifts: unknown[] })
        .gifts;
    const hook = async (event: unknown) => {
      webhookEvent = event;
      return call("/webhooks/stripe", {
        method: "POST",
        headers: { "stripe-signature": "x" },
        body: {},
      });
    };
    expect(await list()).toHaveLength(0);

    await hook({
      id: "evt_1",
      type: "payment_intent.succeeded",
      data: { object: { id: "pi_1", metadata: { giftId } } },
    });
    expect(await list()).toMatchObject([{ id: giftId, status: "paid" }]);

    const refund = (id: string, refunded: boolean) =>
      hook({
        id,
        type: "charge.refunded",
        data: { object: { refunded, payment_intent: "pi_1" } },
      });
    await refund("evt_2", false);
    expect(await list()).toMatchObject([{ status: "paid" }]);
    await refund("evt_3", true);
    expect(await list()).toMatchObject([{ status: "refunded" }]);
  });

  it("keeps a gift, without the person, after the account is deleted", async () => {
    await turnOnPayments();
    const token = await signIn();
    await call("/gifts", { body, token });
    await call("/auth/me", { method: "DELETE", token });
    expect(await db.select().from(schema.gifts)).toMatchObject([
      { userId: null, giftCents: 2550 },
    ]);
  });
});
