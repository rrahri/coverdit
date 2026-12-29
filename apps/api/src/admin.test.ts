import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { beforeAll, describe, expect, it, vi } from "vitest";
import * as schema from "./db/schema";

// The real client talks to Neon over HTTP. Tests swap in an in-memory Postgres with
// the same migrations applied, so the queries run for real.
const pg = new PGlite();
const db = drizzle(pg, { schema });
vi.mock("./db/client", () => ({ getDb: () => db }));
// Sign-ups look the address up over the network. Tests never leave the machine.
vi.mock("./lib/geocode", () => ({ geocode: async () => null }));

const { app } = await import("./index");

const ADA = "ada@example.org";
const GRACE = "grace@example.org";
const CODE = "correct-horse-battery-staple";
const PASSWORD = "a long enough password";

const env = {
  DATABASE_URL: "unused",
  STRIPE_SECRET_KEY: "unused",
  STRIPE_WEBHOOK_SECRET: "unused",
  ADMIN_EMAILS: `${ADA}, ${GRACE}`,
  ADMIN_SETUP_CODE: CODE,
  ASSETS: { fetch: async () => new Response("no file", { status: 404 }) },
};

function call(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    cookie?: string;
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
        ...(options.cookie ? { cookie: options.cookie } : {}),
        ...options.headers,
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
    },
    { ...env, ...overrides },
  );
}

function cookieFrom(response: Response): string {
  return (response.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
}

// A 1x1 PNG: enough for the server's check of the first bytes.
const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

// What every organization sign-up must now carry.
const PLACE = {
  address: "230 Auburn Ave NE",
  city: "Atlanta",
  state: "GA",
  postalCode: "30303",
  category: "grocery",
};

beforeAll(async () => {
  const dir = join(__dirname, "..", "drizzle");
  for (const file of readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort()) {
    for (const statement of readFileSync(join(dir, file), "utf8").split(
      "--> statement-breakpoint",
    )) {
      if (statement.trim()) await pg.exec(statement);
    }
  }
});

describe("admin account setup", () => {
  it("refuses a wrong setup code", async () => {
    const res = await call("/admin/api/setup", {
      body: { email: ADA, password: PASSWORD, setupCode: "wrong" },
    });
    expect(res.status).toBe(403);
  });

  it("refuses an email that is not on the list", async () => {
    const res = await call("/admin/api/setup", {
      body: {
        email: "mallory@example.org",
        password: PASSWORD,
        setupCode: CODE,
      },
    });
    expect(res.status).toBe(403);
  });

  it("refuses everyone when no setup code is configured", async () => {
    const res = await call(
      "/admin/api/setup",
      { body: { email: ADA, password: PASSWORD, setupCode: "x" } },
      { ADMIN_SETUP_CODE: "" },
    );
    expect(res.status).toBe(403);
  });

  it("refuses a short password", async () => {
    const res = await call("/admin/api/setup", {
      body: { email: ADA, password: "short", setupCode: CODE },
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ fields: ["password"] });
  });

  it("creates the account once, signs in, and stores no plain password", async () => {
    const res = await call("/admin/api/setup", {
      body: { email: ADA, password: PASSWORD, setupCode: CODE },
    });
    expect(res.status).toBe(200);
    const setCookie = res.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("__Host-coverdit_admin=");
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("Secure");
    expect(setCookie).toContain("SameSite=Strict");

    const me = await call("/admin/api/me", { cookie: cookieFrom(res) });
    expect(await me.json()).toEqual({ email: ADA });

    const rows = await pg.query<{ password_hash: string }>(
      "select password_hash from admins",
    );
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0]?.password_hash).not.toContain(PASSWORD);

    const again = await call("/admin/api/setup", {
      body: { email: ADA, password: "another long password", setupCode: CODE },
    });
    expect(again.status).toBe(409);
  });
});

describe("admin sign-in", () => {
  it("needs a session for every admin route", async () => {
    for (const path of ["me", "signups", "settings", "audit"]) {
      expect((await call(`/admin/api/${path}`)).status).toBe(401);
    }
    const forged = await call("/admin/api/me", {
      cookie: "__Host-coverdit_admin=made-up",
    });
    expect(forged.status).toBe(401);
  });

  it("signs in with the right password and out again", async () => {
    const res = await call("/admin/api/login", {
      body: { email: ADA, password: PASSWORD },
    });
    expect(res.status).toBe(200);
    const cookie = cookieFrom(res);
    expect((await call("/admin/api/me", { cookie })).status).toBe(200);

    await call("/admin/api/logout", { method: "POST", cookie });
    expect((await call("/admin/api/me", { cookie })).status).toBe(401);
  });

  it("gives the mobile app a token, and never gives one to a browser", async () => {
    const login = (headers: Record<string, string>) =>
      call("/admin/api/login", {
        body: { email: ADA, password: PASSWORD },
        headers,
      });
    const app = await login({ "x-coverdit-client": "app" });
    expect(app.headers.get("set-cookie")).toBeNull();
    const { token } = (await app.json()) as { token: string };
    const headers = { authorization: `Bearer ${token}` };
    expect((await call("/admin/api/me", { headers })).status).toBe(200);
    // Taking the email off the list locks the phone out too.
    expect(
      (await call("/admin/api/me", { headers }, { ADMIN_EMAILS: GRACE }))
        .status,
    ).toBe(401);

    const browser = await login({
      "x-coverdit-client": "app",
      "sec-fetch-site": "same-origin",
    });
    expect(await browser.json()).toEqual({ email: ADA });
    expect(cookieFrom(browser)).not.toBe("");

    await call("/admin/api/logout", { method: "POST", headers });
    expect((await call("/admin/api/me", { headers })).status).toBe(401);
  });

  it("does not take an app account's token as an admin's, even with an admin's email", async () => {
    const res = await call("/auth/sign-in", {
      body: {
        provider: "password",
        email: ADA,
        password: "anyone can type this",
        create: true,
      },
    });
    const { token } = (await res.json()) as { token: string };
    expect(token).toBeTruthy();
    const headers = { authorization: `Bearer ${token}` };
    expect((await call("/auth/me", { headers })).status).toBe(200);
    expect((await call("/admin/api/me", { headers })).status).toBe(401);
    expect((await call("/admin/api/signups", { headers })).status).toBe(401);
  });

  it("gives the same answer for a wrong password and an unknown email", async () => {
    const wrong = await call("/admin/api/login", {
      body: { email: ADA, password: "not the password" },
    });
    const unknown = await call("/admin/api/login", {
      body: { email: "nobody@example.org", password: PASSWORD },
    });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(await wrong.json()).toEqual(await unknown.json());
  });

  it("refuses requests that another website sent", async () => {
    const res = await call("/admin/api/login", {
      body: { email: ADA, password: PASSWORD },
      headers: { "sec-fetch-site": "cross-site" },
    });
    expect(res.status).toBe(403);
  });

  it("locks out an admin who is taken off the list", async () => {
    const res = await call("/admin/api/login", {
      body: { email: ADA, password: PASSWORD },
    });
    const cookie = cookieFrom(res);
    const me = await call("/admin/api/me", { cookie }, { ADMIN_EMAILS: GRACE });
    expect(me.status).toBe(401);
    const login = await call(
      "/admin/api/login",
      { body: { email: ADA, password: PASSWORD } },
      { ADMIN_EMAILS: GRACE },
    );
    expect(login.status).toBe(401);
  });

  it("locks the account after five wrong passwords", async () => {
    await call("/admin/api/setup", {
      body: { email: GRACE, password: PASSWORD, setupCode: CODE },
    });
    for (let i = 0; i < 5; i++) {
      await call("/admin/api/login", {
        body: { email: GRACE, password: "wrong password" },
      });
    }
    const res = await call("/admin/api/login", {
      body: { email: GRACE, password: PASSWORD },
    });
    expect(res.status).toBe(401);
  });
});

describe("sign-ups, logos and approval", () => {
  let cookie = "";
  let id = "";

  beforeAll(async () => {
    cookie = cookieFrom(
      await call("/admin/api/login", {
        body: { email: ADA, password: PASSWORD },
      }),
    );
  });

  it("lists a sign-up with its logo, which is not public yet", async () => {
    const signup = await call("/signups", {
      body: {
        kind: "organization",
        email: "owner@example.org",
        organizationName: "Corner Grocer",
        organizationType: "one_location",
        contactName: "Sam",
        ...PLACE,
        source: "atlanta",
        logo: { type: "image/png", data: PNG },
      },
    });
    expect(signup.status).toBe(200);

    const list = (await (
      await call("/admin/api/signups", { cookie })
    ).json()) as {
      signups: {
        id: string;
        hasLogo: boolean;
        source: string;
        approvedAt: string | null;
      }[];
    };
    expect(list.signups).toHaveLength(1);
    expect(list.signups[0]).toMatchObject({
      hasLogo: true,
      source: "atlanta",
      approvedAt: null,
    });
    expect(JSON.stringify(list)).not.toContain(PNG);
    id = list.signups[0]?.id ?? "";

    expect(await (await call("/partners")).json()).toEqual({ partners: [] });
    expect((await call(`/partners/${id}/logo`)).status).toBe(404);
    const preview = await call(`/admin/api/signups/${id}/logo`, { cookie });
    expect(preview.status).toBe(200);
    expect(preview.headers.get("content-type")).toBe("image/png");
    expect((await call(`/admin/api/signups/${id}/logo`)).status).toBe(401);
  });

  it("shows the logo publicly once approved, and hides it again", async () => {
    const approve = await call(`/admin/api/signups/${id}/approve`, {
      method: "POST",
      cookie,
    });
    expect(approve.status).toBe(200);
    expect(await (await call("/partners")).json()).toEqual({
      partners: [{ name: "Corner Grocer", logoUrl: `/partners/${id}/logo` }],
    });
    const logo = await call(`/partners/${id}/logo`);
    expect(logo.status).toBe(200);
    expect(new Uint8Array(await logo.arrayBuffer()).slice(1, 4)).toEqual(
      new TextEncoder().encode("PNG"),
    );

    await call(`/admin/api/signups/${id}/unapprove`, {
      method: "POST",
      cookie,
    });
    expect(await (await call("/partners")).json()).toEqual({ partners: [] });
  });

  it("does not let a repeat sign-up replace an approved logo", async () => {
    await call(`/admin/api/signups/${id}/approve`, { method: "POST", cookie });
    const jpeg = btoa("\xff\xd8\xff\xe0 pretend jpeg");
    const repeat = await call("/signups", {
      body: {
        kind: "organization",
        email: "owner@example.org",
        organizationName: "Someone Else",
        organizationType: "one_location",
        contactName: "Mallory",
        ...PLACE,
        logo: { type: "image/jpeg", data: jpeg },
      },
    });
    expect(repeat.status).toBe(200);
    const logo = await call(`/partners/${id}/logo`);
    expect(logo.headers.get("content-type")).toBe("image/png");
  });

  it("only approves organizations", async () => {
    await call("/signups", {
      body: { kind: "donor", email: "giver@example.org" },
    });
    const list = (await (
      await call("/admin/api/signups", { cookie })
    ).json()) as {
      signups: { id: string; kind: string }[];
    };
    const donor = list.signups.find((s) => s.kind === "donor");
    const res = await call(`/admin/api/signups/${donor?.id}/approve`, {
      method: "POST",
      cookie,
    });
    expect(res.status).toBe(404);
  });
});

describe("site settings and the activity log", () => {
  let cookie = "";

  beforeAll(async () => {
    cookie = cookieFrom(
      await call("/admin/api/login", {
        body: { email: ADA, password: PASSWORD },
      }),
    );
  });

  it("starts with every trust signal off", async () => {
    const res = (await (await call("/site-settings")).json()) as {
      trust: { enabled: boolean }[];
      contactEmail: string;
    };
    expect(res.trust.every((t) => !t.enabled)).toBe(true);
    expect(res.contactEmail).toBe("hello@coverdit.org");
  });

  it("changes the app's settings, and names the fields it refuses", async () => {
    const saved = (await (
      await call("/admin/api/app-settings", { cookie })
    ).json()) as { payments: Record<string, unknown> };
    const put = (payments: Record<string, unknown>) =>
      call("/admin/api/app-settings", {
        method: "PUT",
        cookie,
        body: { ...saved, payments: { ...saved.payments, ...payments } },
      });
    const refused = await put({ maxCents: 2000 });
    expect(refused.status).toBe(400);
    expect(await refused.json()).toMatchObject({
      fields: ["payments.presetCents"],
    });
    expect((await put({ defaultTipPercent: 7 })).status).toBe(400);

    expect((await put({ presetCents: [500, 1500] })).status).toBe(200);
    expect(await (await call("/app-config")).json()).toMatchObject({
      settings: { payments: { presetCents: [500, 1500], enabled: false } },
    });
  });

  it("will not switch on a trust signal that has no text", async () => {
    const res = await call("/admin/api/settings", {
      method: "PUT",
      cookie,
      body: {
        contactEmail: "",
        trust: [
          { enabled: true, title: "A registered nonprofit", text: "" },
          { enabled: false, title: "", text: "" },
          { enabled: false, title: "", text: "" },
        ],
      },
    });
    expect(res.status).toBe(400);
  });

  it("publishes what is switched on and keeps drafts private", async () => {
    const res = await call("/admin/api/settings", {
      method: "PUT",
      cookie,
      body: {
        contactEmail: "team@example.org",
        trust: [
          { enabled: true, title: "Checked", text: "This one is confirmed." },
          { enabled: false, title: "Draft", text: "Not confirmed yet." },
          { enabled: false, title: "", text: "" },
        ],
      },
    });
    expect(res.status).toBe(200);

    const text = await (await call("/site-settings")).text();
    expect(text).toContain("This one is confirmed.");
    expect(text).toContain("team@example.org");
    expect(text).not.toContain("Not confirmed yet.");

    const mine = await (await call("/admin/api/settings", { cookie })).text();
    expect(mine).toContain("Not confirmed yet.");
  });

  it("keeps settings saved before About and Team existed", async () => {
    const before = (await (await call("/site-settings")).json()) as {
      about: string;
      team: unknown[];
      contactEmail: string;
    };
    expect(before).toMatchObject({
      about: "",
      team: [],
      contactEmail: "team@example.org",
    });
  });

  it("saves the About text and the team, and refuses a nameless person", async () => {
    const current = await (
      await call("/admin/api/settings", { cookie })
    ).json();
    const put = (extra: unknown) =>
      call("/admin/api/settings", {
        method: "PUT",
        cookie,
        body: { ...(current as object), ...(extra as object) },
      });

    expect(
      (await put({ team: [{ name: "", role: "Founder", bio: "" }] })).status,
    ).toBe(400);

    const ok = await put({
      about: "First paragraph.\n\nSecond paragraph.",
      team: [{ name: "Ada Example", role: "Founder", bio: "Started it." }],
    });
    expect(ok.status).toBe(200);
    const site = (await (await call("/site-settings")).json()) as {
      about: string;
      team: { name: string }[];
    };
    expect(site.about).toContain("Second paragraph.");
    expect(site.team).toEqual([
      { name: "Ada Example", role: "Founder", bio: "Started it." },
    ]);
  });

  it("records what admins did, without passwords", async () => {
    const res = (await (await call("/admin/api/audit", { cookie })).json()) as {
      entries: { action: string; adminEmail: string }[];
    };
    const actions = res.entries.map((e) => e.action);
    for (const action of [
      "admin_account_created",
      "admin_signed_in",
      "admin_locked_out",
      "signup_approved",
      "signup_approval_removed",
      "site_settings_changed",
    ]) {
      expect(actions).toContain(action);
    }
    expect(JSON.stringify(res)).not.toContain(PASSWORD);
  });
});
