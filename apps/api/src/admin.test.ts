import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_APP_SETTINGS } from "@coverdit/shared";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { beforeAll, describe, expect, it, vi } from "vitest";
import * as schema from "./db/schema";
import { sha256Hex } from "./lib/passwords";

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

  it("lets an admin add or replace a business's logo", async () => {
    const files = new Map<string, Uint8Array>();
    const MEDIA = {
      put: async (key: string, bytes: Uint8Array) => {
        files.set(key, bytes);
      },
      delete: async (key: string) => {
        files.delete(key);
      },
      get: async (key: string) => {
        const bytes = files.get(key);
        return bytes ? { arrayBuffer: async () => bytes.buffer } : null;
      },
    };
    const jpeg = new Uint8Array(32);
    jpeg.set([0xff, 0xd8, 0xff, 0xe0]);
    const upload = (bytes: Uint8Array, who = cookie, to = id) =>
      app.request(
        `/admin/api/signups/${to}/logo`,
        {
          method: "PUT",
          // What the browser says the file is counts for nothing.
          headers: { "content-type": "image/png", cookie: who },
          body: bytes as unknown as BodyInit,
        },
        { ...env, MEDIA },
      );
    // Only an admin, only a real picture, only a business that exists.
    expect((await upload(jpeg, "")).status).toBe(401);
    expect((await upload(new Uint8Array(32))).status).toBe(415);
    expect(
      (await upload(jpeg, cookie, "00000000-0000-4000-8000-000000000000"))
        .status,
    ).toBe(404);
    expect(files.size).toBe(0);

    expect((await upload(jpeg)).status).toBe(200);
    expect(files.size).toBe(1);
    const shown = await call(`/partners/${id}/logo`, {}, { MEDIA });
    expect(shown.status).toBe(200);
    expect(shown.headers.get("content-type")).toBe("image/jpeg");

    // A second one replaces the first and throws its file away.
    expect((await upload(jpeg)).status).toBe(200);
    expect(files.size).toBe(1);

    const audit = (await (
      await call("/admin/api/audit", { cookie })
    ).json()) as { entries: { action: string; target: string | null }[] };
    expect(
      audit.entries.filter((one) => one.action === "signup_logo_replaced"),
    ).toHaveLength(2);
  });

  it("lets an admin set up a business's items, which wait for its price", async () => {
    const files = new Map<string, Uint8Array>();
    const MEDIA = {
      put: async (key: string, bytes: Uint8Array) => {
        files.set(key, bytes);
      },
      delete: async (key: string) => {
        files.delete(key);
      },
      get: async (key: string) => {
        const bytes = files.get(key);
        return bytes
          ? { body: bytes, size: bytes.byteLength, range: undefined }
          : null;
      },
    };
    const world = { MEDIA };
    type Listed = {
      items: {
        id: string;
        name: string;
        priceCents: number;
        pricePending: boolean;
        media: { kind: string; url: string } | null;
      }[];
    };
    const list = async () =>
      (await (
        await call(`/admin/api/signups/${id}/items`, { cookie })
      ).json()) as Listed;
    const add = (body: unknown, who = cookie, to = id) =>
      call(`/admin/api/signups/${to}/items`, { body, cookie: who });

    // Only an admin, only a business that exists, and it needs a name.
    expect((await add({ name: "Soup" }, "")).status).toBe(401);
    expect(
      (
        await add(
          { name: "Soup" },
          cookie,
          "00000000-0000-4000-8000-000000000000",
        )
      ).status,
    ).toBe(404);
    expect((await add({ name: " " })).status).toBe(400);

    const made = await add({ name: "Soup", description: "A bowl." });
    expect(made.status).toBe(201);
    const { id: itemId } = (await made.json()) as { id: string };
    expect((await list()).items).toEqual([
      expect.objectContaining({
        id: itemId,
        name: "Soup",
        priceCents: 0,
        pricePending: true,
        media: null,
      }),
    ]);

    // A picture: only what really is one.
    const png = new Uint8Array(32);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const send = (bytes: Uint8Array, who = cookie) =>
      app.request(
        `/admin/api/items/${itemId}/media`,
        {
          method: "PUT",
          headers: { "content-type": "image/png", cookie: who },
          body: bytes as unknown as BodyInit,
        },
        { ...env, ...world },
      );
    expect((await send(png, "")).status).toBe(401);
    expect((await send(new Uint8Array(32))).status).toBe(415);
    expect((await send(png)).status).toBe(200);
    expect((await send(png)).status).toBe(200);
    expect(files.size).toBe(1);
    const [listed] = (await list()).items;
    expect(listed?.media?.kind).toBe("photo");
    // The admin can look at it; nobody else can.
    const address = (listed?.media?.url ?? "").split("?")[0] ?? "";
    expect((await call(address, { cookie }, world)).status).toBe(200);
    expect((await call(address, {}, world)).status).toBe(401);

    // The business is approved, yet the item is not on its public wall and
    // cannot be covered: it has no price.
    const wall = (await (await call(`/merchants/${id}/wall`)).json()) as {
      items: unknown[];
    };
    expect(wall.items).toEqual([]);

    expect(
      (
        await call(`/admin/api/items/${itemId}`, {
          method: "PUT",
          cookie,
          body: { name: "Tomato soup" },
        })
      ).status,
    ).toBe(200);
    expect((await list()).items[0]?.name).toBe("Tomato soup");

    // Removing it throws its picture away.
    expect(
      (
        await call(
          `/admin/api/items/${itemId}`,
          { method: "DELETE", cookie },
          world,
        )
      ).status,
    ).toBe(200);
    expect(files.size).toBe(0);
    expect((await list()).items).toEqual([]);

    const audit = (await (
      await call("/admin/api/audit", { cookie })
    ).json()) as { entries: { action: string }[] };
    for (const action of [
      "business_item_added",
      "business_item_media",
      "business_item_changed",
      "business_item_removed",
    ]) {
      expect(audit.entries.some((one) => one.action === action)).toBe(true);
    }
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

  it("tells the website how to move, from the admin's Movement settings", async () => {
    type Site = {
      motion: {
        enabled: boolean;
        speed: number;
        style: string;
        holdToCreate: boolean;
        softPictures: boolean;
        retrySeconds: number;
        passwordReset: boolean;
      };
    };
    const site = async () =>
      ((await (await call("/site-settings")).json()) as Site).motion;
    expect(await site()).toEqual({
      enabled: true,
      speed: 1,
      style: "standard",
      holdToCreate: true,
      softPictures: true,
      retrySeconds: 5,
      passwordReset: true,
    });
    const saved = (await (
      await call("/admin/api/app-settings", { cookie })
    ).json()) as { motion: Record<string, unknown> };
    const put = (motion: Record<string, unknown>) =>
      call("/admin/api/app-settings", {
        method: "PUT",
        cookie,
        body: { ...saved, motion: { ...saved.motion, ...motion } },
      });
    // A style that is not one of the three is refused.
    expect((await put({ style: "wild" })).status).toBe(400);
    expect(
      (await put({ webEnabled: false, speed: 1.5, style: "lively" })).status,
    ).toBe(200);
    expect(await site()).toEqual({
      enabled: false,
      speed: 1.5,
      style: "lively",
      holdToCreate: true,
      softPictures: true,
      retrySeconds: 5,
      passwordReset: true,
    });
    // The switch for all movement stops the website's too.
    expect((await put({ enabled: false, webEnabled: true })).status).toBe(200);
    expect((await site()).enabled).toBe(false);
    expect((await put({})).status).toBe(200);
    expect((await site()).enabled).toBe(true);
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
      { name: "Ada Example", role: "Founder", bio: "Started it.", media: null },
    ]);
  });

  it("lets an admin give someone on the Team page a photo or a short video", async () => {
    const files = new Map<string, Uint8Array>();
    const MEDIA = {
      put: async (key: string, bytes: Uint8Array) => {
        files.set(key, bytes);
      },
      delete: async (key: string) => {
        files.delete(key);
      },
      get: async (key: string) => {
        const bytes = files.get(key);
        return bytes ? { body: bytes, size: bytes.byteLength } : null;
      },
    };
    const png = new Uint8Array(32);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const mp4 = new Uint8Array(32);
    mp4.set([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32]);
    const upload = (bytes: Uint8Array, who = cookie) =>
      app.request(
        "/admin/api/team-media",
        {
          method: "POST",
          // What the browser says the file is counts for nothing.
          headers: { "content-type": "text/html", cookie: who },
          body: bytes as unknown as BodyInit,
        },
        { ...env, MEDIA },
      );
    const current = await (
      await call("/admin/api/settings", { cookie })
    ).json();
    const save = (team: unknown[]) =>
      call(
        "/admin/api/settings",
        { method: "PUT", cookie, body: { ...(current as object), team } },
        { MEDIA },
      );
    const shown = (key: string) => call(`/team/media/${key}`, {}, { MEDIA });

    // Only an admin, and only a real photo or video.
    expect((await upload(png, "")).status).toBe(401);
    expect((await upload(new Uint8Array(32).fill(0x3c))).status).toBe(415);
    const photo = (await (await upload(png)).json()) as {
      key: string;
      type: string;
    };
    expect(photo.type).toBe("image/png");
    const video = (await (await upload(mp4)).json()) as {
      key: string;
      type: string;
    };
    expect(video.type).toBe("video/mp4");

    // Nothing is public until the page is saved with it.
    expect((await shown(photo.key)).status).toBe(404);
    const ada = { name: "Ada Example", role: "Founder", bio: "" };
    expect((await save([{ ...ada, media: photo }])).status).toBe(200);
    const picture = await shown(photo.key);
    expect(picture.status).toBe(200);
    expect(picture.headers.get("content-type")).toBe("image/png");
    expect(picture.headers.get("x-content-type-options")).toBe("nosniff");
    const site = (await (await call("/site-settings")).json()) as {
      team: { media: { key: string } | null }[];
    };
    expect(site.team[0]?.media?.key).toBe(photo.key);

    // A key that is not a Team picture cannot be saved into reach: the
    // page only ever reads its own folder.
    files.set("11111111-1111-4111-8111-111111111111", png);
    await save([
      {
        ...ada,
        media: {
          key: "11111111-1111-4111-8111-111111111111",
          type: "image/png",
        },
      },
    ]);
    expect((await shown("11111111-1111-4111-8111-111111111111")).status).toBe(
      404,
    );
    // And the photo it replaced is gone.
    expect(files.has(`team/${photo.key}`)).toBe(false);

    // Swapping to the video, then removing the person, clears up after itself.
    await save([{ ...ada, media: video }]);
    expect((await shown(video.key)).status).toBe(200);
    await save([]);
    expect((await shown(video.key)).status).toBe(404);
    expect(files.has(`team/${video.key}`)).toBe(false);
  });

  it("lets an admin choose how long the lists of places are reused", async () => {
    const current = await (
      await call("/admin/api/settings", { cookie })
    ).json();
    const put = (listCacheSeconds: number) =>
      call("/admin/api/settings", {
        method: "PUT",
        cookie,
        body: { ...(current as object), listCacheSeconds },
      });
    const rule = async (path: string) =>
      (await call(path)).headers.get("cache-control");

    // Nothing chosen yet: a change shows on the next load.
    expect(await rule("/merchants")).toBe("no-store");
    expect(await rule("/partners")).toBe("no-store");

    expect((await put(-1)).status).toBe(400);
    expect((await put(3601)).status).toBe(400);
    expect((await put(300)).status).toBe(200);
    expect(await rule("/merchants")).toBe("public, max-age=300");
    expect(await rule("/partners")).toBe("public, max-age=300");

    expect((await put(0)).status).toBe(200);
    expect(await rule("/merchants")).toBe("no-store");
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

describe("deleting people and sign-ups", () => {
  let cookie = "";

  beforeAll(async () => {
    cookie = cookieFrom(
      await call("/admin/api/login", {
        body: { email: ADA, password: PASSWORD },
      }),
    );
  });

  async function person(email: string) {
    const [user] = await db
      .insert(schema.users)
      .values({ email, name: "Pat" })
      .returning();
    if (!user) throw new Error("no user");
    await db.insert(schema.userIdentities).values({
      provider: "apple",
      subject: `apple-${email}`,
      userId: user.id,
    });
    await db.insert(schema.userPasswords).values({
      userId: user.id,
      passwordHash: "h",
      passwordSalt: "s",
    });
    await db.insert(schema.userSessions).values({
      userId: user.id,
      tokenHash: `hash-${email}`,
      expiresAt: new Date(Date.now() + 60_000),
    });
    await db.insert(schema.gifts).values({
      requestId: crypto.randomUUID(),
      userId: user.id,
      giftCents: 1000,
      tipCents: 0,
    });
    return user.id;
  }

  it("is closed to anyone signed out", async () => {
    const id = await person("closed@example.org");
    expect((await call("/admin/api/users")).status).toBe(401);
    expect(
      (await call(`/admin/api/users/${id}`, { method: "DELETE" })).status,
    ).toBe(401);
    expect(await db.select().from(schema.users)).not.toHaveLength(0);
  });

  it("lists people with how they sign in, and never a password", async () => {
    const id = await person("listed@example.org");
    const res = await call("/admin/api/users", { cookie });
    const body = (await res.json()) as {
      users: { id: string; signInWith: string[]; gifts: number }[];
    };
    const listed = body.users.find((u) => u.id === id);
    expect(listed?.signInWith).toEqual(["apple", "password"]);
    expect(listed?.gifts).toBe(1);
    expect(JSON.stringify(body)).not.toContain("passwordHash");
  });

  it("deletes a person and their sign-ins, keeps the gift, and frees the email", async () => {
    const id = await person("gone@example.org");
    const res = await call(`/admin/api/users/${id}`, {
      method: "DELETE",
      cookie,
    });
    expect(res.status).toBe(200);

    const left = async (
      table:
        | typeof schema.userIdentities
        | typeof schema.userPasswords
        | typeof schema.userSessions,
    ) => {
      const rows: { userId: string }[] = await db.select().from(table);
      return rows.filter((row) => row.userId === id).length;
    };
    expect(await left(schema.userIdentities)).toBe(0);
    expect(await left(schema.userPasswords)).toBe(0);
    expect(await left(schema.userSessions)).toBe(0);
    const gifts = await db.select().from(schema.gifts);
    expect(gifts.filter((g) => g.userId === id)).toHaveLength(0);
    expect(gifts.some((g) => g.userId === null)).toBe(true);

    // The same email can sign up again.
    await person("gone@example.org");

    expect(
      (await call(`/admin/api/users/${id}`, { method: "DELETE", cookie }))
        .status,
    ).toBe(404);
    const audit = (await (
      await call("/admin/api/audit", { cookie })
    ).json()) as { entries: { action: string; detail: string }[] };
    expect(
      audit.entries.some(
        (e) => e.action === "user_deleted" && e.detail === "gone@example.org",
      ),
    ).toBe(true);
  });

  it("hides an approved business from the home page and the map, and brings it back", async () => {
    await call("/signups", {
      body: {
        kind: "organization",
        email: "hideme@example.org",
        organizationName: "Hide Me Market",
        organizationType: "one_location",
        contactName: "Sam",
        ...PLACE,
        logo: { type: "image/png", data: PNG },
      },
    });
    const [row] = await db
      .update(schema.signups)
      .set({ approvedAt: new Date(), latitude: 33.7, longitude: -84.4 })
      .where(eq(schema.signups.email, "hideme@example.org"))
      .returning();
    if (!row) throw new Error("no sign-up");
    const isPublic = async () => {
      const partners = JSON.stringify(await (await call("/partners")).json());
      const map = JSON.stringify(await (await call("/merchants")).json());
      const logo = (await call(`/partners/${row.id}/logo`)).status;
      return [
        partners.includes("Hide Me Market"),
        map.includes("Hide Me Market"),
        logo === 200,
      ];
    };
    expect(await isPublic()).toEqual([true, true, true]);

    expect(
      (await call(`/admin/api/signups/${row.id}/hide`, { method: "POST" }))
        .status,
    ).toBe(401);
    expect(
      (
        await call(`/admin/api/signups/${row.id}/hide`, {
          method: "POST",
          cookie,
        })
      ).status,
    ).toBe(200);
    expect(await isPublic()).toEqual([false, false, false]);
    const listed = (
      (await (await call("/admin/api/signups", { cookie })).json()) as {
        signups: { id: string; hiddenAt: string | null; approvedAt: string }[];
      }
    ).signups.find((s) => s.id === row.id);
    expect(listed?.hiddenAt).toBeTruthy();
    expect(listed?.approvedAt).toBeTruthy();

    await call(`/admin/api/signups/${row.id}/unhide`, {
      method: "POST",
      cookie,
    });
    expect(await isPublic()).toEqual([true, true, true]);
  });

  it("hides a person: signed out everywhere, kept, and brought back", async () => {
    const id = await person("paused@example.org");
    expect(
      (await call(`/admin/api/users/${id}/hide`, { method: "POST" })).status,
    ).toBe(401);
    expect(
      (await call(`/admin/api/users/${id}/hide`, { method: "POST", cookie }))
        .status,
    ).toBe(200);
    const sessions = await db.select().from(schema.userSessions);
    expect(sessions.filter((s) => s.userId === id)).toHaveLength(0);
    const list = async () =>
      (
        (await (await call("/admin/api/users", { cookie })).json()) as {
          users: { id: string; hiddenAt: string | null; gifts: number }[];
        }
      ).users.find((u) => u.id === id);
    expect((await list())?.hiddenAt).toBeTruthy();
    expect((await list())?.gifts).toBe(1);
    await call(`/admin/api/users/${id}/unhide`, { method: "POST", cookie });
    expect((await list())?.hiddenAt).toBeNull();
  });

  it("deletes a website sign-up, so the same email can sign up again", async () => {
    const send = () =>
      call("/signups", {
        body: { kind: "donor", email: "giver@example.org", name: "Gil" },
      });
    expect((await send()).status).toBeLessThan(300);
    const list = async () =>
      (
        (await (await call("/admin/api/signups", { cookie })).json()) as {
          signups: { id: string; email: string }[];
        }
      ).signups.filter((s) => s.email === "giver@example.org");
    const [row] = await list();
    if (!row) throw new Error("no sign-up");
    expect(
      (await call(`/admin/api/signups/${row.id}`, { method: "DELETE", cookie }))
        .status,
    ).toBe(200);
    expect(await list()).toHaveLength(0);
    expect((await send()).status).toBeLessThan(300);
    expect(await list()).toHaveLength(1);
  });
  it("shows one business's gifts, balance and its city's gifts", async () => {
    const [place] = await db
      .insert(schema.signups)
      .values({
        kind: "organization",
        email: "owner@soup.example",
        organizationName: "Soup Stop",
        city: "Savannah",
        state: "GA",
        stripeAccountId: "acct_test",
        stripePayoutsReady: true,
      })
      .returning({ id: schema.signups.id });
    const path = `/admin/api/signups/${place?.id}/money`;
    expect((await call(path)).status).toBe(401);
    expect(
      (
        await call(`/admin/api/signups/${crypto.randomUUID()}/money`, {
          cookie,
        })
      ).status,
    ).toBe(404);
    const [giver] = await db
      .insert(schema.users)
      .values({ email: "soupgiver@example.org", name: "Lena Ortiz" })
      .returning();
    const [item] = await db
      .insert(schema.wallItems)
      .values({ signupId: place?.id ?? "", name: "Soup", priceCents: 600 })
      .returning();
    const gift = async (values: object) =>
      (
        await db
          .insert(schema.gifts)
          .values({
            requestId: crypto.randomUUID(),
            userId: giver?.id,
            giftCents: 1800,
            tipCents: 90,
            feeCents: 85,
            itemId: item?.id,
            itemName: "Soup",
            quantity: 3,
            status: "paid",
            paidAt: new Date(),
            stripePaymentIntentId: `pi_${crypto.randomUUID()}`,
            ...values,
          })
          .returning()
      )[0];
    const first = await gift({});
    const back = await gift({
      status: "refunded",
      quantity: 1,
      giftCents: 600,
    });
    // A gift of money for the city, half of it applied, and one elsewhere.
    const city = await gift({
      itemId: null,
      itemName: null,
      quantity: 1,
      giftCents: 4000,
      city: "savannah",
      state: "GA",
    });
    await gift({
      itemId: null,
      itemName: null,
      quantity: 1,
      city: "Macon",
      state: "GA",
    });
    await db.insert(schema.giftApplications).values({
      giftId: city?.id ?? "",
      cents: 2000,
      appliedBy: "ada@example.org",
    });
    const unit = (values: object) => ({
      itemId: item?.id ?? "",
      giftId: first?.id,
      ...values,
    });
    await db.insert(schema.wallUnits).values([
      // Handed over and paid for.
      unit({
        status: "redeemed",
        redeemedAt: new Date(),
        transferId: "tr_1",
        transferCents: 600,
        transferredAt: new Date(),
      }),
      // Handed over, payment still owed.
      unit({ status: "redeemed", redeemedAt: new Date() }),
      // A ticket that ran out counts as waiting again.
      unit({ status: "held", heldUntil: new Date(Date.now() - 60_000) }),
      // The refunded gift's item, and one the business put up itself.
      unit({ giftId: back?.id, status: "void" }),
      unit({ giftId: null }),
    ]);

    const body = (await (await call(path, { cookie })).json()) as {
      business: object;
      totals: object;
      city: object;
      gifts: {
        item: string;
        status: string;
        giverName: string;
        paymentId: string;
        units: { status: string; paidCents: number | null }[];
      }[];
    };
    expect(body.business).toMatchObject({
      name: "Soup Stop",
      area: "Savannah, GA",
      payouts: "ready",
    });
    expect(body.totals).toEqual({
      gifts: 1,
      givenCents: 1800,
      waiting: 1,
      waitingCents: 600,
      handed: 2,
      paidCents: 600,
      owedCents: 600,
      refundedCents: 600,
    });
    expect(body.city).toEqual({
      area: "Savannah, GA",
      count: 1,
      giftCents: 4000,
      appliedCents: 2000,
    });
    expect(body.gifts).toHaveLength(2);
    const shown = body.gifts.find((one) => one.status === "paid");
    expect(shown).toMatchObject({
      item: "Soup",
      giverName: "Lena Ortiz",
      paymentId: first?.stripePaymentIntentId,
    });
    expect(shown?.units.map((one) => [one.status, one.paidCents])).toEqual([
      ["handed", 600],
      ["handed", null],
      ["waiting", null],
    ]);
    // Who received an item is never part of it.
    expect(JSON.stringify(body)).not.toMatch(/heldBy|held_by|code/);
  });

  it("lists gifts of money by the city the giver chose", async () => {
    expect((await call("/admin/api/gifts")).status).toBe(401);
    await db.delete(schema.gifts);
    const [giver] = await db
      .insert(schema.users)
      .values({ email: "giver@example.org", name: "Rosa Diaz" })
      .returning();
    const gift = (values: object) =>
      db.insert(schema.gifts).values({
        requestId: crypto.randomUUID(),
        userId: giver?.id,
        giftCents: 1000,
        tipCents: 50,
        feeCents: 62,
        status: "paid",
        paidAt: new Date(),
        ...values,
      });
    await gift({ city: "Atlanta", state: "GA" });
    await gift({ city: "Atlanta", state: "GA", giftCents: 2500 });
    await gift({});
    await gift({ city: "Macon", state: "GA", status: "refunded" });
    // Started and never paid: not a gift.
    await gift({ city: "Atlanta", state: "GA", status: "pending" });
    // No account any more.
    await gift({ userId: null, giftCents: 700 });
    // One that covered an item is on that business's wall, not here, even
    // after the item itself was deleted.
    await gift({ itemName: "Coffee", itemId: null, quantity: 2 });

    const body = (await (
      await call("/admin/api/gifts", { cookie })
    ).json()) as {
      areas: {
        area: string | null;
        appliedCents: number;
        coverditCents: number;
      }[];
      extraCents: number;
      extraCount: number;
      gifts: {
        id: string;
        appliedCents: number;
        applications: {
          id: string;
          cents: number;
          purpose: string;
          note: string | null;
        }[];
        area: string | null;
        giftCents: number;
        status: string;
        giverEmail: string | null;
        giverName: string | null;
      }[];
    };
    // Anywhere first, then each city. A refund is listed but not counted.
    expect(body.areas).toEqual([
      {
        area: null,
        count: 2,
        giftCents: 1700,
        appliedCents: 0,
        coverditCents: 0,
      },
      {
        area: "Atlanta, GA",
        count: 2,
        giftCents: 3500,
        appliedCents: 0,
        coverditCents: 0,
      },
    ]);
    expect(body.gifts).toHaveLength(5);
    expect(body.gifts.filter((one) => one.area === "Atlanta, GA")).toHaveLength(
      2,
    );
    expect(body.gifts.find((one) => one.area === "Macon, GA")).toMatchObject({
      status: "refunded",
      giverEmail: "giver@example.org",
      giverName: "Rosa Diaz",
    });
    expect(body.gifts.find((one) => one.giftCents === 700)).toMatchObject({
      giverEmail: null,
    });

    // Applying a gift: an admin only, all of it or part of it, with a note of
    // what it went to. It comes off the city's "still to apply".
    const big = body.gifts.find((one) => one.giftCents === 2500);
    const refunded = body.gifts.find((one) => one.status === "refunded");
    const apply = (
      id: string | undefined,
      send: { cents?: number; note?: string; purpose?: string } = {},
      who = cookie,
    ) => call(`/admin/api/gifts/${id}/apply`, { body: send, cookie: who });
    const list = async () =>
      (await (
        await call("/admin/api/gifts", { cookie })
      ).json()) as typeof body;
    expect((await apply(big?.id, {}, "")).status).toBe(401);
    expect((await apply(big?.id, { note: "x".repeat(201) })).status).toBe(400);
    expect((await apply(big?.id, { cents: 0 })).status).toBe(400);
    expect((await apply(refunded?.id)).status).toBe(404);
    expect((await apply(crypto.randomUUID())).status).toBe(404);
    // More than the gift is refused, and says what is left.
    const over = await apply(big?.id, { cents: 2501 });
    expect(over.status).toBe(409);
    expect(await over.json()).toEqual({
      error: "too_much",
      remainingCents: 2500,
    });

    // Split: $10 to one person, then $5, then whatever is left.
    expect(
      (await apply(big?.id, { cents: 1000, note: "Two meals" })).status,
    ).toBe(200);
    expect((await apply(big?.id, { cents: 500 })).status).toBe(200);
    expect((await apply(big?.id, { cents: 1001 })).status).toBe(409);
    let now = await list();
    expect(now.areas[1]).toEqual({
      area: "Atlanta, GA",
      count: 2,
      giftCents: 3500,
      appliedCents: 1500,
      coverditCents: 0,
    });
    expect(now.gifts.find((one) => one.id === big?.id)).toMatchObject({
      appliedCents: 1500,
      applications: [
        { cents: 1000, note: "Two meals", appliedBy: ADA },
        { cents: 500, note: null, appliedBy: ADA },
      ],
    });
    expect((await apply(big?.id, { note: "A haircut" })).status).toBe(200);
    expect((await apply(big?.id)).status).toBe(409);
    now = await list();
    const applied = now.gifts.find((one) => one.id === big?.id);
    expect(applied?.appliedCents).toBe(2500);
    expect(applied?.applications[2]).toMatchObject({
      cents: 1000,
      note: "A haircut",
    });
    const log = async () =>
      (
        (await (await call("/admin/api/audit", { cookie })).json()) as {
          entries: { action: string; target: string | null; detail: string }[];
        }
      ).entries;
    expect(
      (await log())
        .filter((one) => one.action === "gift_applied")
        .map((one) => one.detail),
    ).toContain("$10.00 of $25.00: Two meals");

    // Taking one amount back, for one recorded by mistake.
    const undo = (useId: string | undefined, who = cookie) =>
      call(`/admin/api/gifts/${big?.id}/apply/${useId}`, {
        method: "DELETE",
        cookie: who,
      });
    const first = applied?.applications[0]?.id;
    expect((await undo(first, "")).status).toBe(401);
    expect((await undo(crypto.randomUUID())).status).toBe(404);
    expect((await undo(first)).status).toBe(200);
    expect((await undo(first)).status).toBe(404);
    now = await list();
    expect(now.gifts.find((one) => one.id === big?.id)?.appliedCents).toBe(
      1500,
    );
    expect(now.areas[1]?.appliedCents).toBe(1500);
    expect((await log()).some((one) => one.action === "gift_unapplied")).toBe(
      true,
    );

    // One amount from a city's gifts, oldest first: Atlanta has $10 untouched
    // in its older gift and $10 left in the $25 one.
    const fromArea = (send: object, who = cookie) =>
      call("/admin/api/gifts/apply", { body: send, cookie: who });
    expect(
      (await fromArea({ area: "Atlanta, GA", cents: 100 }, "")).status,
    ).toBe(401);
    expect((await fromArea({ area: "Atlanta, GA" })).status).toBe(400);
    expect((await fromArea({ area: "Nowhere, ZZ", cents: 100 })).status).toBe(
      404,
    );
    // A refunded gift is not there to apply.
    expect((await fromArea({ area: "Macon, GA", cents: 100 })).status).toBe(
      404,
    );
    const tooMuch = await fromArea({ area: "Atlanta, GA", cents: 2001 });
    expect(tooMuch.status).toBe(409);
    expect(await tooMuch.json()).toEqual({
      error: "too_much",
      remainingCents: 2000,
    });
    const drawn = await fromArea({
      area: "Atlanta, GA",
      cents: 1200,
      note: "Groceries",
    });
    expect(drawn.status).toBe(200);
    expect(await drawn.json()).toEqual({ ok: true, gifts: 2 });
    now = await list();
    expect(now.areas[1]?.appliedCents).toBe(2700);
    const atlanta = now.gifts.filter((one) => one.area === "Atlanta, GA");
    // The older $10 gift is used up before the $25 one is touched again.
    expect(atlanta.find((one) => one.giftCents === 1000)).toMatchObject({
      appliedCents: 1000,
      applications: [{ cents: 1000, note: "Groceries" }],
    });
    expect(atlanta.find((one) => one.id === big?.id)?.appliedCents).toBe(1700);
    expect(
      (await log()).find((one) => one.action === "gifts_applied"),
    ).toMatchObject({
      target: "Atlanta, GA",
      detail: "$12.00 from 2 gifts: Groceries",
    });
    // A city gift is only ever for a person there; a gift with no city may
    // also be kept to help run Coverdit.
    expect(
      (await fromArea({ area: "Atlanta, GA", cents: 100, purpose: "coverdit" }))
        .status,
    ).toBe(422);
    expect(
      (await apply(big?.id, { cents: 100, purpose: "coverdit" })).status,
    ).toBe(422);
    expect(
      (await fromArea({ area: null, cents: 100, purpose: "bank" })).status,
    ).toBe(400);
    expect(
      (await fromArea({ area: null, cents: 700, purpose: "coverdit" })).status,
    ).toBe(200);
    now = await list();
    expect(now.areas[0]).toMatchObject({
      area: null,
      appliedCents: 700,
      coverditCents: 700,
    });
    expect(
      now.gifts
        .flatMap((one) => one.applications)
        .filter((use) => use.purpose === "coverdit")
        .map((use) => use.cents),
    ).toEqual([700]);
    expect(
      (await log()).find((one) => one.action === "gifts_applied")?.detail,
    ).toBe("$7.00 from 1 gift, kept to help run Coverdit");
    // The extras givers added on top: 50 cents on each paid gift, of any kind.
    expect(now).toMatchObject({ extraCents: 250, extraCount: 5 });

    // And the rest of the gifts with no city, for a person.
    expect((await fromArea({ area: null, cents: 1000 })).status).toBe(200);
    expect((await fromArea({ area: null, cents: 1 })).status).toBe(409);
    expect((await list()).areas[0]).toMatchObject({
      area: null,
      giftCents: 1700,
      appliedCents: 1700,
    });
  });
});

describe("pages that moved into the FAQ", () => {
  it("send old links on to it", async () => {
    const questions = await call("/questions");
    expect(questions.status).toBe(301);
    expect(questions.headers.get("location")).toBe("/faq");
    const business = await call("/for-businesses");
    expect(business.headers.get("location")).toBe("/faq#businesses");
  });
});

describe("prospects and invitations", () => {
  let cookie = "";
  const mail: { to: string; subject: string; text: string; html: string }[] =
    [];
  const EMAIL = {
    send: async (message: (typeof mail)[number]) => {
      mail.push(message);
    },
  };
  const post = (path: string, body: unknown, method?: string) =>
    call(`/admin/api${path}`, { body, cookie, method }, { EMAIL });
  type Row = {
    kind: string;
    id: string;
    email: string;
    stage: string;
    emailsSent: number;
    optedOut: boolean;
    blocked: string | null;
  };
  const list = async () =>
    (await (await call("/admin/api/prospects", { cookie })).json()) as {
      rows: Row[];
      ready: boolean;
    };
  const outreach = async (changes: object) => {
    const value = {
      ...DEFAULT_APP_SETTINGS,
      outreach: { ...DEFAULT_APP_SETTINGS.outreach, ...changes },
    };
    await db
      .insert(schema.settings)
      .values({ key: "app", value })
      .onConflictDoUpdate({ target: schema.settings.key, set: { value } });
  };
  const send = async (targets: { kind: string; id: string }[]) =>
    (await (await post("/outreach/send", { targets })).json()) as {
      error?: string;
      results: { id: string; sent: boolean; reason: string | null }[];
    };
  const CAFE = {
    organizationName: "Rosa's <b>Cafe</b>",
    email: "Rosa@Cafe.example",
    website: "https://cafe.example",
    items: "coffee and breakfast sandwiches",
    contactName: "Rosa",
  };

  beforeAll(async () => {
    cookie = cookieFrom(
      await call("/admin/api/login", {
        body: { email: ADA, password: PASSWORD },
      }),
    );
  });

  it("is only for a signed-in admin", async () => {
    expect((await call("/admin/api/prospects")).status).toBe(401);
    expect((await call("/admin/api/prospects", { body: CAFE })).status).toBe(
      401,
    );
    expect(
      (
        await call("/admin/api/outreach/send", {
          body: { targets: [{ kind: "prospect", id: crypto.randomUUID() }] },
        })
      ).status,
    ).toBe(401);
  });

  it("keeps a list of prospects, one for each address", async () => {
    const made = await post("/prospects", CAFE);
    expect(made.status).toBe(201);
    // The same address again, however it is typed.
    expect(
      (await post("/prospects", { ...CAFE, email: "rosa@cafe.example" }))
        .status,
    ).toBe(409);
    // A slip in the address, and nothing to cover, are refused.
    expect(
      (await post("/prospects", { ...CAFE, email: "x@cafe.con" })).status,
    ).toBe(400);
    expect((await post("/prospects", { ...CAFE, items: "" })).status).toBe(400);
    const { rows, ready } = await list();
    const cafe = rows.find((row) => row.email === "rosa@cafe.example");
    expect(cafe).toMatchObject({
      kind: "prospect",
      stage: "not_started",
      emailsSent: 0,
      blocked: null,
    });
    // No postal address yet, so nothing may be sent.
    expect(ready).toBe(false);
    const changed = await post(
      `/prospects/${cafe?.id}`,
      { ...CAFE, items: "coffee" },
      "PUT",
    );
    expect(changed.status).toBe(200);
  });

  it("sends nothing without a postal address, or while switched off", async () => {
    const { rows } = await list();
    const cafe = rows.find((row) => row.email === "rosa@cafe.example");
    const target = [{ kind: "prospect", id: cafe?.id ?? "" }];
    expect((await send(target)).error).toBe("address_missing");
    await outreach({ postalAddress: "1 Main St, Atlanta, GA", enabled: false });
    expect((await send(target)).error).toBe("outreach_off");
    expect(mail).toHaveLength(0);
  });

  it("shows the email, sends it once, and honors the gap, the limit and a request to stop", async () => {
    await outreach({
      postalAddress: "1 Main St, Atlanta, GA",
      minDaysBetween: 14,
      maxEmails: 2,
    });
    const cafe = (await list()).rows.find(
      (row) => row.email === "rosa@cafe.example",
    );
    const target = { kind: "prospect", id: cafe?.id ?? "" };

    // Looking sends nothing.
    const preview = (await (
      await post("/outreach/preview", target)
    ).json()) as { subject: string; html: string };
    expect(preview.subject).toContain("Rosa's <b>Cafe</b>");
    expect(preview.html).not.toContain("<b>Cafe</b>");
    expect(mail).toHaveLength(0);

    // Named twice, written to once.
    const first = await send([target, target]);
    expect(first.results).toEqual([{ ...target, sent: true, reason: null }]);
    expect(mail).toHaveLength(1);
    expect(mail[0]?.to).toBe("rosa@cafe.example");
    expect(mail[0]?.text).toContain("Hello Rosa,");
    expect(mail[0]?.text).toContain(
      "Let community members and non-profits cover coffee at Rosa's <b>Cafe</b>.",
    );
    expect(mail[0]?.subject).toBe(
      "Let community members and non-profits cover something at Rosa's <b>Cafe</b>",
    );
    // The brand's logo is at the top, with its name where pictures are off.
    expect(mail[0]?.html).toContain(
      '<img src="https://coverdit.org/wordmark.png" alt="Coverdit"',
    );
    expect(mail[0]?.text).toContain("Coverdit, 1 Main St, Atlanta, GA");
    expect(mail[0]?.text).toContain("https://coverdit.org/signup");
    const token = /unsubscribe\?t=([A-Za-z0-9_-]+)/.exec(
      mail[0]?.text ?? "",
    )?.[1];
    expect(token).toBeTruthy();
    // Only a hash of the link's value is kept.
    const [kept] = await db.select().from(schema.outreachSends);
    expect(kept?.tokenHash).not.toBe(token);

    // Too soon for another.
    expect((await send([target])).results[0]?.reason).toBe("too_soon");
    expect(mail).toHaveLength(1);

    // After the gap, a second; then the limit is reached for good.
    await db
      .update(schema.outreachSends)
      .set({ sentAt: new Date(Date.now() - 15 * 86_400_000) });
    expect((await send([target])).results[0]?.sent).toBe(true);
    await db
      .update(schema.outreachSends)
      .set({ sentAt: new Date(Date.now() - 15 * 86_400_000) });
    expect((await send([target])).results[0]?.reason).toBe("limit");
    expect(mail).toHaveLength(2);

    // The link in the email stops any more, whatever the limit says later. A
    // made-up link gets the same answer and changes nothing.
    await outreach({ postalAddress: "1 Main St, Atlanta, GA", maxEmails: 10 });
    const wrong = await call("/outreach/unsubscribe", {
      body: { token: "x".repeat(40) },
    });
    expect(wrong.status).toBe(200);
    expect(
      (await list()).rows.find((row) => row.id === target.id)?.optedOut,
    ).toBe(false);
    const stop = await call("/outreach/unsubscribe", { body: { token } });
    expect(stop.status).toBe(200);
    expect(
      (await list()).rows.find((row) => row.id === target.id),
    ).toMatchObject({ optedOut: true, blocked: "opted_out", emailsSent: 2 });
    expect((await send([target])).results[0]?.reason).toBe("opted_out");
    expect(mail).toHaveLength(2);

    // Taking the prospect off the list and adding it again does not undo that.
    await post(`/prospects/${target.id}`, undefined, "DELETE");
    await post("/prospects", CAFE);
    expect(
      (await list()).rows.find((row) => row.email === "rosa@cafe.example"),
    ).toMatchObject({ optedOut: true, emailsSent: 2 });
  });

  it("counts the neighbors who ask for a prospect in the app, and can wait for them", async () => {
    mail.length = 0;
    await outreach({
      postalAddress: "1 Main St, Atlanta, GA",
      minInterested: 2,
    });
    await post("/prospects", {
      organizationName: "Fade Barbers",
      email: "hi@fade.example",
      items: "haircuts",
    });
    const neighbor = async (email: string) => {
      const [user] = await db
        .insert(schema.users)
        .values({ email })
        .returning({ id: schema.users.id });
      const token = `token-${email}`;
      await db.insert(schema.userSessions).values({
        userId: user?.id ?? "",
        tokenHash: await sha256Hex(token),
        expiresAt: new Date(Date.now() + 60_000),
      });
      return { authorization: `Bearer ${token}` };
    };
    type Wanted = {
      places: {
        id: string;
        name: string;
        interested: number;
        mine: boolean;
      }[];
    };
    const wanted = async (headers?: Record<string, string>) =>
      (await (await call("/give/wanted", { headers })).json()) as Wanted;

    // The app is shown the name and what might be covered, and nothing else.
    // Rosa's asked us to stop, so it is not shown.
    const open = await wanted();
    expect(open.places.map((place) => place.name)).toEqual(["Fade Barbers"]);
    expect(JSON.stringify(open)).not.toContain("fade.example");
    const fade = open.places[0]?.id ?? "";
    const target = { kind: "prospect", id: fade };

    // Asking needs an account, and counts once for each person.
    expect(
      (await call(`/give/wanted/${fade}`, { method: "POST" })).status,
    ).toBe(401);
    const ann = await neighbor("ann@example.org");
    const bo = await neighbor("bo@example.org");
    for (const who of [ann, ann]) {
      expect(
        (await call(`/give/wanted/${fade}`, { method: "POST", headers: who }))
          .status,
      ).toBe(200);
    }
    expect((await wanted(ann)).places[0]).toMatchObject({
      interested: 1,
      mine: true,
    });
    expect((await wanted(bo)).places[0]).toMatchObject({
      interested: 1,
      mine: false,
    });

    // One is short of the two the admin asked to wait for.
    expect((await list()).rows.find((row) => row.id === fade)).toMatchObject({
      interested: 1,
      blocked: "waiting",
    });
    expect((await send([target])).results[0]?.reason).toBe("waiting");
    expect(mail).toHaveLength(0);

    // A second neighbor, and the invitation goes with the real number.
    await call(`/give/wanted/${fade}`, { method: "POST", headers: bo });
    expect((await send([target])).results[0]?.sent).toBe(true);
    expect(mail[0]?.subject).toBe(
      "2 givers want to cover something at Fade Barbers",
    );
    expect(mail[0]?.text).toContain(
      "2 givers want to cover haircuts at Fade Barbers.",
    );

    // Taking it back lowers the count.
    await call(`/give/wanted/${fade}`, { method: "DELETE", headers: bo });
    expect((await wanted(bo)).places[0]).toMatchObject({
      interested: 1,
      mine: false,
    });

    // Switched off, the app is shown nothing and cannot ask.
    await outreach({
      postalAddress: "1 Main St, Atlanta, GA",
      askNeighbors: false,
    });
    expect((await wanted()).places).toEqual([]);
    expect(
      (await call(`/give/wanted/${fade}`, { method: "POST", headers: bo }))
        .status,
    ).toBe(404);
    await outreach({ postalAddress: "1 Main St, Atlanta, GA" });
  });

  it("lets an admin replace the Coverdit logo everywhere, and go back", async () => {
    const files = new Map<string, Uint8Array>();
    const MEDIA = {
      put: async (key: string, bytes: Uint8Array) => {
        files.set(key, bytes);
      },
      delete: async (key: string) => {
        files.delete(key);
      },
      get: async (key: string) => {
        const bytes = files.get(key);
        return bytes ? { arrayBuffer: async () => bytes.buffer } : null;
      },
    };
    const ASSETS = { fetch: async () => new Response("built in") };
    const world = { MEDIA, ASSETS };
    const png = new Uint8Array(32);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const upload = (bytes: Uint8Array, who = cookie) =>
      app.request(
        "/admin/api/brand-logo",
        {
          method: "PUT",
          // What the browser says the file is counts for nothing.
          headers: { "content-type": "image/png", cookie: who },
          body: bytes as unknown as BodyInit,
        },
        { ...env, ...world },
      );
    const logo = () => call("/wordmark.png", {}, world);
    const config = async () =>
      (await (await call("/app-config", {}, world)).json()) as {
        brandLogoUrl: string | null;
      };

    // With nothing uploaded, the website's own file is served.
    expect(await (await logo()).text()).toBe("built in");
    expect((await config()).brandLogoUrl).toBeNull();

    // Only an admin, and only what really is a PNG or JPEG.
    expect((await upload(png, "")).status).toBe(401);
    expect((await upload(new Uint8Array(32))).status).toBe(415);
    expect(files.size).toBe(0);

    expect((await upload(png)).status).toBe(200);
    const shown = await logo();
    expect(shown.headers.get("content-type")).toBe("image/png");
    expect(shown.headers.get("x-content-type-options")).toBe("nosniff");
    expect(new Uint8Array(await shown.arrayBuffer())).toEqual(png);
    const first = (await config()).brandLogoUrl;
    expect(first).toMatch(/^\/wordmark\.png\?v=[0-9a-f]{8}$/);

    // A second upload replaces the first: one file kept, and a new address so
    // the app fetches it afresh.
    const jpeg = new Uint8Array(32);
    jpeg.set([0xff, 0xd8, 0xff, 0xe0]);
    expect((await upload(jpeg)).status).toBe(200);
    expect(files.size).toBe(1);
    expect((await logo()).headers.get("content-type")).toBe("image/jpeg");
    expect((await config()).brandLogoUrl).not.toBe(first);

    // Going back is for an admin too, and the file is thrown away.
    const remove = (who: string) =>
      call("/admin/api/brand-logo", { method: "DELETE", cookie: who }, world);
    expect((await remove("")).status).toBe(401);
    expect((await remove(cookie)).status).toBe(200);
    expect(files.size).toBe(0);
    expect(await (await logo()).text()).toBe("built in");
    expect((await config()).brandLogoUrl).toBeNull();
  });

  it("puts a prospect's logo beside Coverdit's, and opens with the admin's own line", async () => {
    const files = new Map<string, Uint8Array>();
    const MEDIA = {
      put: async (key: string, bytes: Uint8Array) => {
        files.set(key, bytes);
      },
      delete: async (key: string) => {
        files.delete(key);
      },
      get: async (key: string) => {
        const bytes = files.get(key);
        return bytes ? { arrayBuffer: async () => bytes.buffer } : null;
      },
    };
    const png = new Uint8Array(32);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const upload = (
      id: string,
      type: string,
      bytes: Uint8Array,
      who = cookie,
    ) =>
      app.request(
        `/admin/api/prospects/${id}/logo`,
        {
          method: "PUT",
          headers: { "content-type": type, cookie: who },
          body: bytes as unknown as BodyInit,
        },
        { ...env, MEDIA },
      );
    const fade = (await list()).rows.find(
      (row) => row.email === "hi@fade.example",
    ) as Row & { logoUrl: string | null };
    expect(fade.logoUrl).toBeNull();

    // Only an admin, only a PNG or JPEG, and only what really is one.
    expect((await upload(fade.id, "image/png", png, "")).status).toBe(401);
    expect((await upload(fade.id, "image/webp", png)).status).toBe(415);
    expect((await upload(fade.id, "image/jpeg", png)).status).toBe(415);
    expect(files.size).toBe(0);
    const saved = await upload(fade.id, "image/png", png);
    expect(saved.status).toBe(200);
    const { logoUrl } = (await saved.json()) as { logoUrl: string };
    expect(logoUrl).toMatch(/^\/outreach\/logo\/[0-9a-f-]{36}$/);

    // Anyone can fetch it by that name, as an email program must; nothing else
    // in the bucket is served there.
    const shown = await call(logoUrl, {}, { MEDIA });
    expect(shown.status).toBe(200);
    expect(shown.headers.get("content-type")).toBe("image/png");
    files.set("11111111-1111-4111-8111-111111111111", png);
    expect(
      (
        await call(
          "/outreach/logo/11111111-1111-4111-8111-111111111111",
          {},
          { MEDIA },
        )
      ).status,
    ).toBe(404);
    files.delete("11111111-1111-4111-8111-111111111111");

    // The invitation shows their logo, then Coverdit's, and opens with the line
    // from the settings. One neighbor is still asking from the test before.
    await outreach({
      postalAddress: "1 Main St, Atlanta, GA",
      opening: "Let {business} offer {items} to a neighbor <i>today</i>.",
    });
    const target = { kind: "prospect", id: fade.id };
    const preview = async () =>
      (await (await post("/outreach/preview", target)).json()) as {
        subject: string;
        html: string;
      };
    const withCount = await preview();
    // Fade Barbers was written to once already, so its next is a reminder.
    expect(withCount.subject).toBe(
      "A reminder: 1 giver wants to cover something at Fade Barbers",
    );
    const theirs = withCount.html.indexOf(`https://coverdit.org${logoUrl}`);
    expect(theirs).toBeGreaterThan(-1);
    expect(theirs).toBeLessThan(withCount.html.indexOf("wordmark.png"));
    expect(withCount.html).toContain('alt="Fade Barbers"');
    await db.delete(schema.prospectInterest);
    const plain = await preview();
    expect(plain.subject).toBe(
      "A reminder: Let Fade Barbers offer something to a neighbor <i>today</i>",
    );
    expect(plain.html).toContain("&lt;i&gt;today&lt;/i&gt;");
    expect(plain.html).not.toContain("<i>today</i>");

    // From a link: the server fetches it once and keeps its own copy. Only a
    // public address is fetched, and a web page is not a picture.
    const fetched: string[] = [];
    const real = globalThis.fetch;
    globalThis.fetch = (async (input: URL | string) => {
      const url = String(input);
      fetched.push(url);
      return url.endsWith("/logo.png")
        ? new Response(png, { headers: { "content-type": "image/png" } })
        : new Response("<html>a page that is not a picture</html>", {
            headers: { "content-type": "image/png" },
          });
    }) as typeof fetch;
    const link = (url: string) =>
      call(
        `/admin/api/prospects/${fade.id}/logo-link`,
        { body: { url }, cookie },
        { MEDIA },
      );
    try {
      for (const bad of [
        "http://localhost/logo.png",
        "http://10.0.0.5/logo.png",
        "https://coverdit.org/logo.png",
        "file:///etc/passwd",
      ]) {
        expect((await link(bad)).status).toBe(400);
      }
      expect(fetched).toEqual([]);
      expect((await link("https://fade.example/about")).status).toBe(415);
      const linked = await link("https://fade.example/logo.png");
      expect(linked.status).toBe(200);
      const body = (await linked.json()) as { logoUrl: string };
      expect(body.logoUrl).not.toBe(logoUrl);
      // The email points at Coverdit's copy, never at the other website.
      const html = (await preview()).html;
      expect(html).toContain(`https://coverdit.org${body.logoUrl}`);
      expect(html).not.toContain("fade.example/logo.png");
    } finally {
      globalThis.fetch = real;
    }
    expect(files.size).toBe(1);

    // A new logo replaces the file; removing it, or the prospect, deletes it.
    await upload(fade.id, "image/png", png);
    expect(files.size).toBe(1);
    expect((await call(logoUrl, {}, { MEDIA })).status).toBe(404);
    await call(
      `/admin/api/prospects/${fade.id}/logo`,
      { method: "DELETE", cookie },
      { MEDIA },
    );
    expect(files.size).toBe(0);
    expect((await preview()).html).not.toContain("/outreach/logo/");
    await outreach({ postalAddress: "1 Main St, Atlanta, GA" });
  });

  it("follows up on its own once switched on, never first, and counts the stages", async () => {
    const { runFollowUps } = await import("./routes/outreach");
    const run = () =>
      runFollowUps({ ...env, EMAIL } as unknown as Parameters<
        typeof runFollowUps
      >[0]);
    const address = { postalAddress: "1 Main St, Atlanta, GA" };
    const backdate = (email: string, days: number) =>
      db
        .update(schema.outreachSends)
        .set({ sentAt: new Date(Date.now() - days * 86_400_000) })
        .where(eq(schema.outreachSends.email, email));
    mail.length = 0;
    await db.delete(schema.prospectInterest);
    await post("/prospects", {
      organizationName: "Never Written",
      email: "new@never.example",
      items: "soup",
    });
    // Fade Barbers has had one email; make it old enough for another.
    await backdate("hi@fade.example", 20);

    // Off by default, however long it has been.
    await outreach(address);
    expect(await run()).toBe(0);
    expect(mail).toHaveLength(0);

    // On: Fade is written to, as a reminder. Never Written has had no first
    // email from an admin, and Rosa's asked us to stop, so neither is.
    await outreach({ ...address, followUps: true });
    type Funnel = {
      listed: number;
      emailed: number;
      converted: number;
      optedOut: number;
      followUpDue: number;
    };
    const funnel = async () =>
      ((await list()) as unknown as { funnel: Funnel }).funnel;
    expect(await funnel()).toMatchObject({ followUpDue: 1, optedOut: 1 });
    expect(await run()).toBe(1);
    expect(mail.map((sent) => sent.to)).toEqual(["hi@fade.example"]);
    expect(mail[0]?.subject).toMatch(/^A reminder: /);
    expect(mail[0]?.text).toContain("We wrote a little while ago");
    expect(mail[0]?.text).toContain("coverdit.org/unsubscribe?t=");

    // Nothing more the same day: the gap holds for the job as for an admin.
    expect(await run()).toBe(0);
    expect(await funnel()).toMatchObject({ followUpDue: 0 });

    // The third is the last allowed, and says so. After it, no more ever go.
    await backdate("hi@fade.example", 20);
    expect(await run()).toBe(1);
    expect(mail[1]?.text).toContain("this is the last time we will");
    await backdate("hi@fade.example", 400);
    expect(await run()).toBe(0);
    expect(mail).toHaveLength(2);

    // The activity log says these went on their own.
    const log = await db
      .select({ by: schema.auditLog.adminEmail })
      .from(schema.auditLog)
      .where(eq(schema.auditLog.action, "outreach_followup_sent"));
    expect(log).toEqual([{ by: "automatic" }, { by: "automatic" }]);

    // The counts: everyone listed, and who has been emailed.
    const counts = await funnel();
    const rows = (await list()).rows;
    expect(counts.listed).toBe(rows.length);
    expect(counts.emailed).toBe(
      rows.filter(
        (row) => (row as unknown as { emailsSent: number }).emailsSent > 0,
      ).length,
    );
    await outreach(address);
  });

  it("writes differently to a business that signed up and is not approved", async () => {
    mail.length = 0;
    const [waiting] = await db
      .insert(schema.signups)
      .values({
        kind: "organization",
        email: "owner@bakery.example",
        organizationName: "Sweet Bakery",
        ...PLACE,
      })
      .returning({ id: schema.signups.id });
    const row = (await list()).rows.find((r) => r.id === waiting?.id);
    expect(row).toMatchObject({ kind: "signup", stage: "applied" });
    const target = { kind: "signup", id: waiting?.id ?? "" };
    expect((await send([target])).results[0]?.sent).toBe(true);
    expect(mail[0]?.subject).toBe("Sweet Bakery: a few steps left on Coverdit");
    expect(mail[0]?.text).toContain("https://coverdit.org/manage");

    // Once approved it is a partner: off the list, and not written to.
    await db
      .update(schema.signups)
      .set({ approvedAt: new Date() })
      .where(eq(schema.signups.id, waiting?.id ?? ""));
    expect((await list()).rows.some((r) => r.id === waiting?.id)).toBe(false);
    expect((await send([target])).results[0]?.reason).toBe("not_found");
  });
  it("takes a business a person suggests and keeps them as its referrer", async () => {
    const business = async (changes: object) => {
      const value = {
        ...DEFAULT_APP_SETTINGS,
        business: { ...DEFAULT_APP_SETTINGS.business, ...changes },
      };
      await db
        .insert(schema.settings)
        .values({ key: "app", value })
        .onConflictDoUpdate({ target: schema.settings.key, set: { value } });
    };
    await business({ suggestionsPerDay: 2 });
    const [user] = await db
      .insert(schema.users)
      .values({ email: "kim@example.org", name: "Kim Lee" })
      .returning({ id: schema.users.id });
    await db.insert(schema.userSessions).values({
      userId: user?.id ?? "",
      tokenHash: await sha256Hex("token-kim@example.org-suggests"),
      expiresAt: new Date(Date.now() + 60_000),
    });
    const kim = { authorization: "Bearer token-kim@example.org-suggests" };
    const suggest = (body: unknown, headers?: Record<string, string>) =>
      call("/suggestions", { body, headers });

    // Only someone signed in, and the name is needed.
    expect((await suggest({ businessName: "Bean Cafe" })).status).toBe(401);
    expect((await suggest({ website: "bean.example" }, kim)).status).toBe(400);
    expect(
      (
        await suggest(
          {
            businessName: "Bean <b>Cafe</b>",
            website: "bean.example",
            contact: "Ask for Jo, jo@bean.example, 404 555 0100",
            note: "On Main St",
          },
          kim,
        )
      ).status,
    ).toBe(201);
    expect((await suggest({ businessName: "Other Shop" }, kim)).status).toBe(
      201,
    );
    // No more than the day's limit from one person.
    expect((await suggest({ businessName: "Third" }, kim)).status).toBe(429);

    // An admin only, and it is nowhere public: not a prospect, not in the app.
    expect((await call("/admin/api/suggestions")).status).toBe(401);
    type Suggestion = {
      id: string;
      businessName: string;
      contact: string;
      referrerName: string | null;
      referrerEmail: string | null;
    };
    const waiting = async () =>
      (
        (await (await call("/admin/api/suggestions", { cookie })).json()) as {
          suggestions: Suggestion[];
        }
      ).suggestions;
    const before = await waiting();
    expect(before).toHaveLength(2);
    const bean = before.find((one) => one.businessName.startsWith("Bean"));
    expect(bean).toMatchObject({
      businessName: "Bean <b>Cafe</b>",
      contact: "Ask for Jo, jo@bean.example, 404 555 0100",
      referrerName: "Kim Lee",
      referrerEmail: "kim@example.org",
    });
    const rowsBefore = (await list()).rows.length;

    // The admin adds it to the list: Kim is the referrer, and it stops waiting.
    const made = await post("/prospects", {
      organizationName: "Bean Cafe",
      email: "jo@bean.example",
      items: "coffee",
      suggestionId: bean?.id,
    });
    expect(made.status).toBe(201);
    const { id } = (await made.json()) as { id: string };
    const rows = (await list()).rows as (Row & { referrer: string | null })[];
    expect(rows).toHaveLength(rowsBefore + 1);
    expect(rows.find((row) => row.id === id)?.referrer).toBe(
      "Kim Lee, kim@example.org",
    );
    expect(
      rows.filter((row) => row.id !== id).every((row) => row.referrer === null),
    ).toBe(true);
    expect((await waiting()).map((one) => one.businessName)).toEqual([
      "Other Shop",
    ]);

    // Dismissing the other one, once.
    const other = (await waiting())[0];
    const drop = (who: string) =>
      call(`/admin/api/suggestions/${other?.id}`, {
        method: "DELETE",
        cookie: who,
      });
    expect((await drop("")).status).toBe(401);
    expect((await drop(cookie)).status).toBe(200);
    expect((await drop(cookie)).status).toBe(404);
    expect(await waiting()).toHaveLength(0);

    // Switched off, the app's route is gone.
    await business({ suggestionsEnabled: false });
    expect((await suggest({ businessName: "Late" }, kim)).status).toBe(404);
  });
  it("gives a person a link for a business, emails it once, and keeps who brought the business in", async () => {
    const settings = async (business: object, outreach: object) => {
      const value = {
        ...DEFAULT_APP_SETTINGS,
        business: { ...DEFAULT_APP_SETTINGS.business, ...business },
        outreach: { ...DEFAULT_APP_SETTINGS.outreach, ...outreach },
      };
      await db
        .insert(schema.settings)
        .values({ key: "app", value })
        .onConflictDoUpdate({ target: schema.settings.key, set: { value } });
    };
    const signedIn = async (email: string) => {
      const [user] = await db
        .insert(schema.users)
        .values({ email, name: "Pat Doe" })
        .returning({ id: schema.users.id });
      await db.insert(schema.userSessions).values({
        userId: user?.id ?? "",
        tokenHash: await sha256Hex(`token-${email}`),
        expiresAt: new Date(Date.now() + 60_000),
      });
      return { authorization: `Bearer token-${email}` };
    };
    const pat = await signedIn("pat@example.org");
    const lee = await signedIn("lee@example.org");
    mail.length = 0;
    await settings({ inviteEmailsPerDay: 2 }, {});

    type Made = { id: string; link: string; canEmail: boolean };
    const add = async (businessName: string, headers = pat) =>
      (await (
        await call(
          "/suggestions",
          { body: { businessName, address: "9 Oak St, Macon, GA" }, headers },
          { EMAIL },
        )
      ).json()) as Made;
    const email = (id: string, to: unknown, headers?: Record<string, string>) =>
      call(
        `/suggestions/${id}/email`,
        { body: { email: to }, headers },
        { EMAIL },
      );

    const deli = await add("Oak <i>Deli</i>");
    expect(deli.link).toBe(`https://coverdit.org/signup?ref=${deli.id}`);
    expect(deli.canEmail).toBe(true);
    // The code a person holds up holds our sign-up link and nothing else.
    const qr = await call(`/qr/invite/${deli.id}`);
    expect(qr.status).toBe(200);
    expect(qr.headers.get("content-type")).toBe("image/svg+xml");
    expect((await call("/qr/invite/https%3A%2F%2Fevil.example")).status).toBe(
      404,
    );

    // Nothing goes out with no postal address to print on it.
    expect((await email(deli.id, "owner@oakdeli.example", pat)).status).toBe(
      503,
    );
    await settings(
      { inviteEmailsPerDay: 2 },
      { postalAddress: "1 Main St, Atlanta, GA" },
    );
    // Only the person who added it, signed in, and only a real address.
    expect((await email(deli.id, "owner@oakdeli.example")).status).toBe(401);
    expect((await email(deli.id, "owner@oakdeli.example", lee)).status).toBe(
      404,
    );
    expect((await email(deli.id, "owner@oakdeli.con", pat)).status).toBe(400);
    expect(mail).toHaveLength(0);

    expect((await email(deli.id, "Owner@OakDeli.example", pat)).status).toBe(
      200,
    );
    expect(mail).toHaveLength(1);
    const sent = mail[0];
    expect(sent?.to).toBe("owner@oakdeli.example");
    expect(sent?.text).toContain(deli.link);
    expect(sent?.text).toContain("Coverdit, 1 Main St, Atlanta, GA");
    // What the person typed is escaped, and they are never named.
    expect(sent?.html).toContain("Oak &lt;i&gt;Deli&lt;/i&gt;");
    expect(sent?.html).not.toContain("<i>Deli");
    expect(`${sent?.text}${sent?.html}`).not.toContain("Pat");
    expect(`${sent?.text}${sent?.html}`).not.toContain("pat@example.org");

    // Once for a suggestion, and never twice to an address, whoever asks.
    const again = await email(deli.id, "other@oakdeli.example", pat);
    expect(again.status).toBe(409);
    expect(await again.json()).toEqual({ error: "already_sent" });
    const leeDeli = await add("Oak Deli", lee);
    const same = await email(leeDeli.id, "owner@oakdeli.example", lee);
    expect(same.status).toBe(409);
    expect(await same.json()).toEqual({ error: "cannot_email" });

    // The link in the email stops any more, for this and for an admin's.
    const token = /unsubscribe\?t=([\w-]+)/.exec(sent?.text ?? "")?.[1];
    expect(
      (await call("/outreach/unsubscribe", { body: { token } })).status,
    ).toBe(200);
    const [stopped] = await db
      .select()
      .from(schema.outreachOptOuts)
      .where(eq(schema.outreachOptOuts.email, "owner@oakdeli.example"));
    expect(stopped).toBeTruthy();

    // A few a day from one person.
    const two = await add("Second Place");
    expect((await email(two.id, "hi@second.example", pat)).status).toBe(200);
    const three = await add("Third Place");
    expect((await email(three.id, "hi@third.example", pat)).status).toBe(429);
    expect(mail).toHaveLength(2);

    // The business signs up from the link: the admin sees who brought it in.
    const signup = await call("/signups", {
      body: {
        kind: "organization",
        email: "owner@oakdeli.example",
        organizationName: "Oak Deli",
        organizationType: "one_location",
        contactName: "Sam",
        ...PLACE,
        ref: deli.id,
      },
    });
    expect(signup.status).toBe(200);
    const listed = (
      (await (await call("/admin/api/suggestions", { cookie })).json()) as {
        suggestions: {
          id: string;
          address: string;
          inviteEmail: string | null;
          signedUp: boolean;
          referrerEmail: string | null;
        }[];
      }
    ).suggestions;
    expect(listed.find((one) => one.id === deli.id)).toMatchObject({
      address: "9 Oak St, Macon, GA",
      inviteEmail: "owner@oakdeli.example",
      signedUp: true,
      referrerEmail: "pat@example.org",
    });
    expect(listed.find((one) => one.id === three.id)).toMatchObject({
      inviteEmail: null,
      signedUp: false,
    });

    // The admin's switch.
    await settings(
      { inviteEmailEnabled: false },
      { postalAddress: "1 Main St, Atlanta, GA" },
    );
    expect((await add("Fourth Place")).canEmail).toBe(false);
    expect((await email(three.id, "hi@third.example", pat)).status).toBe(503);
  });
});

describe("Apple's domain file for Apple Pay on the website", () => {
  it("is served as Apple signed it, naming coverdit.org", async () => {
    const res = await call(
      "/.well-known/apple-developer-merchantid-domain-association.txt",
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/plain");
    const body = await res.text();
    expect(body.startsWith("MIIQXwYJKoZIhvcNAQcC")).toBe(true);
    expect(body).toHaveLength(5667);
    const decoded = atob(
      body.replace(/\n/g, "").replace(/-/g, "+").replace(/_/g, "/"),
    );
    expect(decoded).toContain('"domain":"coverdit.org"');
  });

  it("serves Stripe's file at the same name without .txt", async () => {
    const res = await call(
      "/.well-known/apple-developer-merchantid-domain-association",
    );
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toMatch(/^[0-9A-F]{9094}$/);
  });
});
