import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_APP_SETTINGS as SHIPPED_SETTINGS } from "@coverdit/shared";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "./db/schema";

// An in-memory Postgres with the real migrations, as in the other API tests.
const pg = new PGlite();
const db = drizzle(pg, { schema });
vi.mock("./db/client", () => ({ getDb: () => db }));
vi.mock("./lib/geocode", () => ({ geocode: async () => null }));

const createIntent = vi.fn();
const retrieveIntent = vi.fn();
const createAccount = vi.fn();
const retrieveAccount = vi.fn();
const createAccountLink = vi.fn();
const createTransfer = vi.fn();
let webhookEvent: unknown;
vi.mock("stripe", () => ({
  default: class {
    static createFetchHttpClient() {}
    static createSubtleCryptoProvider() {}
    paymentIntents = { create: createIntent, retrieve: retrieveIntent };
    accounts = { create: createAccount, retrieve: retrieveAccount };
    accountLinks = { create: createAccountLink };
    transfers = { create: createTransfer };
    webhooks = { constructEventAsync: async () => webhookEvent };
  },
}));

const { app } = await import("./index");

// Stands in for the R2 bucket: enough of put, get (whole or a byte range) and delete.
const files = new Map<string, Uint8Array>();
const MEDIA = {
  put: async (key: string, bytes: Uint8Array) => {
    files.set(key, bytes);
  },
  delete: async (key: string) => {
    files.delete(key);
  },
  get: async (key: string, options?: { range?: Headers }) => {
    const all = files.get(key);
    if (!all) return null;
    const match = /bytes=(\d+)-(\d*)/.exec(options?.range?.get("range") ?? "");
    const offset = match ? Number(match[1]) : 0;
    const end = match?.[2] ? Number(match[2]) : all.length - 1;
    const part = all.slice(offset, end + 1);
    return {
      body: part,
      arrayBuffer: async () => part.buffer as ArrayBuffer,
      size: all.length,
      range: { offset, length: part.length },
    };
  },
};

// Stands in for the email service, and keeps what was sent.
const sent: { to: string; subject: string; text: string; html: string }[] = [];
const ADMIN = "ada@example.org";
const env = {
  EMAIL: {
    send: async (message: (typeof sent)[number]) => {
      sent.push(message);
      return { messageId: "m" };
    },
  },
  DATABASE_URL: "unused",
  STRIPE_SECRET_KEY: "sk_test_x",
  STRIPE_PUBLISHABLE_KEY: "pk_test_x",
  STRIPE_WEBHOOK_SECRET: "unused",
  MEDIA,
  ADMIN_EMAILS: ADMIN,
  ADMIN_SETUP_CODE: "correct-horse-battery-staple",
  ASSETS: { fetch: async () => new Response("no file", { status: 404 }) },
};

function call(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    token?: string;
    cookie?: string;
    headers?: Record<string, string>;
  } = {},
) {
  return app.request(
    path,
    {
      method: options.method ?? (options.body ? "POST" : "GET"),
      headers: {
        "content-type": "application/json",
        ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
        ...(options.cookie ? { cookie: options.cookie } : {}),
        ...options.headers,
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
    },
    env,
  );
}
const json = async <T>(response: Response | Promise<Response>) =>
  (await (await response).json()) as T;

// A new app account, signed in with an email and a password.
async function person(email: string) {
  const { token, account } = await json<{
    token: string;
    account: { id: string };
  }>(
    call("/auth/sign-in", {
      body: {
        provider: "password",
        email,
        password: "correct horse",
        create: true,
      },
    }),
  );
  return { token, id: account.id };
}

async function business(name: string, approved = true) {
  const [row] = await db
    .insert(schema.signups)
    .values({
      kind: "organization",
      email: `${name.toLowerCase().replace(/\W+/g, "-")}@example.org`,
      organizationName: name,
      organizationType: "one_location",
      address: "230 Auburn Ave NE",
      city: "Atlanta",
      state: "GA",
      postalCode: "30303",
      category: "cafe",
      latitude: 33.755,
      longitude: -84.38,
      approvedAt: approved ? new Date() : null,
    })
    .returning({ id: schema.signups.id });
  return row?.id as string;
}

// These tests fill walls the quick way, from the business's own stock, which
// an admin has to switch on. One test below checks what happens while it is off.
const DEFAULT_APP_SETTINGS = {
  ...SHIPPED_SETTINGS,
  wall: { ...SHIPPED_SETTINGS.wall, ownStockEnabled: true },
};

async function saveSettings(wall: object = {}, paymentsOn = true) {
  const value = {
    ...DEFAULT_APP_SETTINGS,
    payments: { ...DEFAULT_APP_SETTINGS.payments, enabled: paymentsOn },
    wall: { ...DEFAULT_APP_SETTINGS.wall, ...wall },
  };
  await db
    .insert(schema.settings)
    .values({ key: "app", value })
    .onConflictDoUpdate({ target: schema.settings.key, set: { value } });
}

type Wall = {
  merchant: { name: string; available: number };
  items: {
    id: string;
    name: string;
    priceCents: number;
    active: boolean;
    available: number;
    media: { kind: string; url: string } | null;
  }[];
};
const wallOf = (id: string) => json<Wall>(call(`/merchants/${id}/wall`));
type Managed = {
  walls: {
    id: string;
    live: boolean;
    items: {
      id: string;
      name: string;
      available: number;
      ownStock: number;
      held: number;
      redeemed: number;
      media?: { kind: string; url: string } | null;
    }[];
    can: { stock: boolean };
    holds: {
      itemName: string;
      itemId: string | null;
      claimedAt: string | null;
      claimer: { name: string | null; email: string | null } | null;
    }[];
    handedOver: {
      itemName: string;
      claimer: { email: string | null } | null;
    }[];
  }[];
};
type Ticket = { id: string; code: string; itemName: string; expiresAt: string };

// A business with one manager, ready for items.
async function managedWall(name = "Corner Cafe") {
  const wallId = await business(name);
  const owner = await person(`owner-${Math.random()}@example.org`);
  await db
    .insert(schema.wallManagers)
    .values({ signupId: wallId, userId: owner.id });
  const addItem = async (item: object) =>
    (
      await json<{ id: string }>(
        call(`/business/walls/${wallId}/items`, {
          token: owner.token,
          body: item,
        }),
      )
    ).id;
  const stock = (itemId: string, count: number) =>
    call(`/business/items/${itemId}/stock`, {
      method: "PUT",
      token: owner.token,
      body: { count },
    });
  return { wallId, owner, addItem, stock };
}

const hook = async (event: unknown) => {
  webhookEvent = event;
  return call("/webhooks/stripe", {
    method: "POST",
    headers: { "stripe-signature": "x" },
    body: {},
  });
};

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
  await db.delete(schema.signups);
  await db.delete(schema.users);
  await db.delete(schema.settings);
  await db
    .insert(schema.settings)
    .values({ key: "app", value: DEFAULT_APP_SETTINGS });
  await db.delete(schema.stripeEvents);
  files.clear();
  sent.length = 0;
  createIntent.mockReset();
  for (const fake of [
    retrieveIntent,
    createAccount,
    retrieveAccount,
    createAccountLink,
    createTransfer,
  ]) {
    fake.mockReset();
  }
  createIntent.mockResolvedValue({ id: "pi_1", client_secret: "pi_1_secret" });
});

describe("managing a wall", () => {
  it("is only for the accounts an admin has named", async () => {
    const { wallId, owner, addItem } = await managedWall();
    const stranger = await person("stranger@example.org");
    const coffee = { name: "Coffee", priceCents: 300 };

    const path = `/business/walls/${wallId}/items`;
    expect((await call(path, { body: coffee })).status).toBe(401);
    expect(
      (await call(path, { body: coffee, token: stranger.token })).status,
    ).toBe(404);
    const itemId = await addItem(coffee);

    for (const [method, url, body] of [
      ["PUT", `/business/items/${itemId}`, { ...coffee, priceCents: 1 }],
      ["PUT", `/business/items/${itemId}/stock`, { count: 5 }],
      ["DELETE", `/business/items/${itemId}`, undefined],
      ["POST", `/business/walls/${wallId}/redeem`, { code: "ABCDEF" }],
    ] as const) {
      const res = await call(url, { method, body, token: stranger.token });
      expect(res.status).toBe(404);
    }
    expect(
      (await json<Managed>(call("/business", { token: stranger.token }))).walls,
    ).toEqual([]);
    const mine = await json<Managed>(call("/business", { token: owner.token }));
    expect(mine.walls).toMatchObject([
      { id: wallId, live: true, items: [{ name: "Coffee", available: 0 }] },
    ]);
  });

  it("adds, changes, pauses and removes items within the admin's limits", async () => {
    await saveSettings({ maxItemCents: 1000, maxItems: 2 });
    const { wallId, owner, addItem, stock } = await managedWall();
    const post = (body: object) =>
      call(`/business/walls/${wallId}/items`, { token: owner.token, body });

    expect((await post({ name: "", priceCents: 300 })).status).toBe(400);
    expect((await post({ name: "Feast", priceCents: 1001 })).status).toBe(422);
    const coffee = await addItem({ name: "Coffee", priceCents: 300 });
    const soup = await addItem({
      name: "Soup",
      priceCents: 0,
      description: "From our kitchen",
    });
    expect((await post({ name: "Third", priceCents: 100 })).status).toBe(422);

    await call(`/business/items/${coffee}`, {
      method: "PUT",
      token: owner.token,
      body: { name: "Large coffee", priceCents: 450, active: false },
    });
    // Paused with none waiting: off the public wall.
    expect((await wallOf(wallId)).items.map((i) => i.name)).toEqual(["Soup"]);

    // The business puts up its own stock, then takes some back.
    expect((await stock(soup, 51)).status).toBe(422);
    await stock(soup, 4);
    await stock(soup, 1);
    await stock(coffee, 2);
    const wall = await wallOf(wallId);
    expect(wall.merchant.available).toBe(3);
    expect(wall.items).toMatchObject([
      { name: "Large coffee", priceCents: 450, active: false, available: 2 },
      { name: "Soup", priceCents: 0, available: 1 },
    ]);
    const list = await json<{
      merchants: { id: string; available: number }[];
    }>(call("/merchants"));
    expect(list.merchants.find((m) => m.id === wallId)?.available).toBe(3);

    // Removing an item takes its own stock with it.
    expect(
      (
        await call(`/business/items/${soup}`, {
          method: "DELETE",
          token: owner.token,
        })
      ).status,
    ).toBe(204);
    expect((await wallOf(wallId)).items.map((i) => i.name)).toEqual([
      "Large coffee",
    ]);
  });

  it("shows no wall for a business that is not approved or is hidden", async () => {
    const waiting = await business("Not Yet", false);
    expect((await call(`/merchants/${waiting}/wall`)).status).toBe(404);
    const { wallId } = await managedWall();
    await db
      .update(schema.signups)
      .set({ hiddenAt: new Date() })
      .where(eq(schema.signups.id, wallId));
    expect((await call(`/merchants/${wallId}/wall`)).status).toBe(404);
    expect((await call("/merchants/nonsense/wall")).status).toBe(404);
  });
});

describe("a photo or video of an item", () => {
  const JPEG = new Uint8Array([
    0xff,
    0xd8,
    0xff,
    0xe0,
    ...new Array(60).fill(7),
  ]);
  const MP4 = new Uint8Array([
    0,
    0,
    0,
    24,
    0x66,
    0x74,
    0x79,
    0x70,
    ...new Array(92).fill(9),
  ]);
  const upload = (
    itemId: string,
    token: string | undefined,
    bytes: Uint8Array,
    type: string,
  ) =>
    app.request(
      `/business/items/${itemId}/media`,
      {
        method: "PUT",
        headers: {
          "content-type": type,
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        body: new Blob([bytes as BlobPart]),
      },
      env,
    );
  const mediaOf = async (wallId: string) =>
    (await wallOf(wallId)).items[0]?.media;

  it("can be seen by the business itself before approval, and by nobody else", async () => {
    const wallId = await business("Waiting Cafe", false);
    const owner = await person("waiting-owner@example.org");
    await db
      .insert(schema.wallManagers)
      .values({ signupId: wallId, userId: owner.id });
    const { id: soup } = await json<{ id: string }>(
      call(`/business/walls/${wallId}/items`, {
        token: owner.token,
        body: { name: "Soup", priceCents: 0 },
      }),
    );
    const sent = await upload(soup, owner.token, JPEG, "image/jpeg");
    expect(sent.status).toBe(200);
    const { media: open } = (await sent.json()) as { media: { url: string } };
    // The public address does nothing until the business is approved.
    expect((await call(open.url)).status).toBe(404);

    const mine = await json<Managed>(call("/business", { token: owner.token }));
    const own = mine.walls[0]?.items[0]?.media?.url ?? "";
    expect(own).toContain(`/business/items/${soup}/media`);
    const served = await call(own, { token: owner.token });
    expect(served.status).toBe(200);
    expect(served.headers.get("cache-control")).toContain("private");
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(JPEG);
    const stranger = await person("stranger@example.org");
    expect((await call(own, { token: stranger.token })).status).toBe(404);
    expect((await call(own)).status).toBe(401);
  });

  it("is added by the business, shown on the wall, replaced and removed", async () => {
    const { wallId, owner, addItem } = await managedWall();
    const soup = await addItem({ name: "Soup", priceCents: 0 });
    expect(await mediaOf(wallId)).toBeNull();

    const stranger = await person("stranger@example.org");
    expect((await upload(soup, undefined, JPEG, "image/jpeg")).status).toBe(
      401,
    );
    expect(
      (await upload(soup, stranger.token, JPEG, "image/jpeg")).status,
    ).toBe(404);
    // Not a kind we take, and a file that is not what it says it is.
    expect(
      (await upload(soup, owner.token, JPEG, "image/svg+xml")).status,
    ).toBe(415);
    expect((await upload(soup, owner.token, MP4, "image/jpeg")).status).toBe(
      415,
    );
    expect(files.size).toBe(0);

    expect((await upload(soup, owner.token, JPEG, "image/jpeg")).status).toBe(
      200,
    );
    const photo = await mediaOf(wallId);
    expect(photo).toMatchObject({ kind: "photo" });
    const served = await call(photo?.url ?? "");
    expect(served.status).toBe(200);
    expect(served.headers.get("content-type")).toBe("image/jpeg");
    expect(served.headers.get("x-content-type-options")).toBe("nosniff");
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(JPEG);
    expect(
      (await json<Managed>(call("/business", { token: owner.token }))).walls[0]
        ?.items[0],
    ).toMatchObject({ media: { kind: "photo" } });

    // A video takes its place; the old file is gone and its address stops working.
    expect(
      (await upload(soup, owner.token, MP4, "video/mp4; codecs=avc1")).status,
    ).toBe(200);
    const video = await mediaOf(wallId);
    expect(video).toMatchObject({ kind: "video" });
    expect(files.size).toBe(1);
    expect((await call(photo?.url ?? "")).status).toBe(404);
    // iPhones ask for a video in pieces.
    const piece = await call(video?.url ?? "", {
      headers: { range: "bytes=10-19" },
    });
    expect(piece.status).toBe(206);
    expect(piece.headers.get("content-range")).toBe("bytes 10-19/100");
    expect((await piece.arrayBuffer()).byteLength).toBe(10);

    // Hiding the business hides its pictures too.
    await db
      .update(schema.signups)
      .set({ hiddenAt: new Date() })
      .where(eq(schema.signups.id, wallId));
    expect((await call(video?.url ?? "")).status).toBe(404);
    await db
      .update(schema.signups)
      .set({ hiddenAt: null })
      .where(eq(schema.signups.id, wallId));

    const removed = await call(`/business/items/${soup}/media`, {
      method: "DELETE",
      token: owner.token,
    });
    expect(removed.status).toBe(204);
    expect(await mediaOf(wallId)).toBeNull();
    expect(files.size).toBe(0);
  });

  it("keeps to the admin's size limits and switch, and cleans up with the item", async () => {
    await saveSettings({ maxPhotoMb: 1 });
    const { owner, addItem } = await managedWall();
    const soup = await addItem({ name: "Soup", priceCents: 0 });
    const big = new Uint8Array(1024 * 1024 + 1);
    big.set([0xff, 0xd8, 0xff]);
    const refused = await upload(soup, owner.token, big, "image/jpeg");
    expect(refused.status).toBe(413);
    expect(await refused.json()).toMatchObject({ kind: "photo" });

    await upload(soup, owner.token, JPEG, "image/jpeg");
    expect(files.size).toBe(1);
    await call(`/business/items/${soup}`, {
      method: "DELETE",
      token: owner.token,
    });
    expect(files.size).toBe(0);

    await saveSettings({ mediaEnabled: false });
    const bread = await addItem({ name: "Bread", priceCents: 0 });
    expect((await upload(bread, owner.token, JPEG, "image/jpeg")).status).toBe(
      503,
    );
  });
});

describe("claiming", () => {
  it("holds one item for a signed-in person and hands it over once, by code", async () => {
    const { wallId, owner, addItem, stock } = await managedWall();
    const soup = await addItem({ name: "Soup", priceCents: 0 });
    await stock(soup, 2);
    const claim = `/wall/items/${soup}/claim`;

    expect((await call(claim, { method: "POST" })).status).toBe(401);
    const ana = await person("ana@example.org");
    const made = await call(claim, { method: "POST", token: ana.token });
    expect(made.status).toBe(201);
    const ticket = (await made.json()) as Ticket;
    expect(ticket.code).toMatch(/^[A-Z2-9]{6}$/);
    expect(ticket.itemName).toBe("Soup");
    expect(new Date(ticket.expiresAt).getTime()).toBeGreaterThan(Date.now());
    expect((await wallOf(wallId)).items[0]?.available).toBe(1);
    expect(
      (
        await json<{ tickets: Ticket[] }>(
          call("/tickets", { token: ana.token }),
        )
      ).tickets,
    ).toMatchObject([{ id: ticket.id, code: ticket.code }]);
    const managed = await json<Managed>(
      call("/business", { token: owner.token }),
    );
    // The business sees what was claimed, until when, and who by, since Ana
    // was signed in. It is never sent the code itself.
    expect(managed.walls[0]?.holds).toMatchObject([
      {
        itemName: "Soup",
        expiresAt: ticket.expiresAt,
        claimer: { email: "ana@example.org" },
      },
    ]);
    expect(managed.walls[0]?.holds[0]?.claimedAt).toBeTruthy();
    // And which of its items it is, so the counter can show its picture.
    expect(managed.walls[0]?.holds[0]?.itemId).toBe(
      managed.walls[0]?.items.find((item) => item.name === "Soup")?.id,
    );
    expect(JSON.stringify(managed)).not.toContain(ticket.code);
    expect(managed.walls[0]?.handedOver).toEqual([]);
    expect(managed.walls[0]?.items[0]).toMatchObject({ held: 1, available: 1 });

    // The ticket names the location once the business has, and only someone
    // who runs that business can say what it is called.
    type Shown = {
      tickets: { logoUrl: string | null; storeNumber: string | null }[];
    };
    const shown = () => json<Shown>(call("/tickets", { token: ana.token }));
    expect((await shown()).tickets[0]).toMatchObject({ storeNumber: null });
    const store = (token: string, storeNumber: string | null) =>
      call(`/business/walls/${wallId}/store-number`, {
        method: "PUT",
        token,
        body: { storeNumber },
      });
    expect((await store(ana.token, "99")).status).toBe(404);
    expect((await store(owner.token, "x".repeat(25))).status).toBe(400);
    expect((await store(owner.token, " 12 ")).status).toBe(200);
    expect((await shown()).tickets[0]).toMatchObject({ storeNumber: "12" });
    expect(
      (await json<Managed>(call("/business", { token: owner.token }))).walls[0],
    ).toMatchObject({ storeNumber: "12" });
    await db
      .update(schema.signups)
      .set({ logoData: btoa("picture"), logoType: "image/png" })
      .where(eq(schema.signups.id, wallId));
    expect((await shown()).tickets[0]?.logoUrl).toBe(
      `/partners/${wallId}/logo`,
    );

    const redeem = (code: string, token = owner.token) =>
      call(`/business/walls/${wallId}/redeem`, { token, body: { code } });
    expect((await redeem("ZZZZZZ")).status).toBe(404);
    // Another business cannot take the code.
    const other = await managedWall("Other Place");
    expect(
      (
        await call(`/business/walls/${other.wallId}/redeem`, {
          token: other.owner.token,
          body: { code: ticket.code },
        })
      ).status,
    ).toBe(404);
    const done = await redeem(ticket.code.toLowerCase());
    expect(done.status).toBe(200);
    expect(await done.json()).toEqual({ itemName: "Soup" });
    expect((await redeem(ticket.code)).status).toBe(404);
    expect(
      (
        await json<{ tickets: Ticket[] }>(
          call("/tickets", { token: ana.token }),
        )
      ).tickets,
    ).toEqual([]);
    expect(
      (await json<Managed>(call("/business", { token: owner.token }))).walls[0]
        ?.items[0],
    ).toMatchObject({ held: 0, redeemed: 1, available: 1 });
    // Handed over, it moves to the latest hand-overs with the same details.
    const after = (
      await json<Managed>(call("/business", { token: owner.token }))
    ).walls[0];
    expect(after?.holds).toEqual([]);
    expect(after?.handedOver).toMatchObject([
      { itemName: "Soup", claimer: { email: "ana@example.org" } },
    ]);
    // A guest is never named, and an admin can switch the details off.
    const guest = { "x-coverdit-guest": "g".repeat(40) };
    expect((await call(claim, { method: "POST", headers: guest })).status).toBe(
      201,
    );
    expect(
      (await json<Managed>(call("/business", { token: owner.token }))).walls[0]
        ?.holds,
    ).toMatchObject([{ itemName: "Soup", claimer: null }]);
    await db.delete(schema.settings);
    await db.insert(schema.settings).values({
      key: "app",
      value: {
        ...DEFAULT_APP_SETTINGS,
        business: {
          ...DEFAULT_APP_SETTINGS.business,
          claimerDetailsShown: false,
        },
      },
    });
    expect(
      (await json<Managed>(call("/business", { token: owner.token }))).walls[0]
        ?.handedOver,
    ).toMatchObject([{ itemName: "Soup", claimer: null }]);
  });

  it("puts an item on a wall only when a giver covers it, unless an admin allows more", async () => {
    const { owner, addItem, stock } = await managedWall();
    const soup = await addItem({ name: "Soup", priceCents: 500 });
    // As shipped: a business cannot fill its own wall.
    await db.delete(schema.settings);
    expect((await stock(soup, 2)).status).toBe(403);
    const mine = (
      await json<Managed>(call("/business", { token: owner.token }))
    ).walls[0];
    expect(mine?.can.stock).toBe(false);
    expect(mine?.items[0]).toMatchObject({ available: 0, ownStock: 0 });
    // An admin can let businesses do it again.
    await saveSettings();
    expect((await stock(soup, 2)).status).toBe(200);
  });

  it("stops at the admin's limits and when nothing is left", async () => {
    await saveSettings({ maxActiveTickets: 1, maxClaimsPerDay: 2 });
    const { addItem, stock } = await managedWall();
    const soup = await addItem({ name: "Soup", priceCents: 0 });
    await stock(soup, 3);
    const ana = await person("ana@example.org");
    const claim = (token: string) =>
      call(`/wall/items/${soup}/claim`, { method: "POST", token });

    const first = (await (await claim(ana.token)).json()) as Ticket;
    expect((await claim(ana.token)).status).toBe(409);
    // Giving one back frees the person to claim again, and does not use up the day.
    expect(
      (
        await call(`/tickets/${first.id}`, {
          method: "DELETE",
          token: ana.token,
        })
      ).status,
    ).toBe(204);
    expect((await claim(ana.token)).status).toBe(201);
    await db
      .update(schema.wallUnits)
      .set({ status: "redeemed" })
      .where(eq(schema.wallUnits.heldBy, ana.id));
    expect((await claim(ana.token)).status).toBe(201);
    await db
      .update(schema.wallUnits)
      .set({ status: "redeemed" })
      .where(eq(schema.wallUnits.heldBy, ana.id));
    expect((await claim(ana.token)).status).toBe(429);

    const ben = await person("ben@example.org");
    expect((await claim(ben.token)).status).toBe(201);
    const cy = await person("cy@example.org");
    const none = await claim(cy.token);
    expect(none.status).toBe(409);
    expect(await none.json()).toEqual({ error: "none_left" });

    await saveSettings({ claimsEnabled: false });
    expect((await claim(cy.token)).status).toBe(503);
  });

  it("puts an item back on the wall when its hold runs out", async () => {
    const { wallId, owner, addItem, stock } = await managedWall();
    const soup = await addItem({ name: "Soup", priceCents: 0 });
    await stock(soup, 1);
    const ana = await person("ana@example.org");
    const ticket = (await (
      await call(`/wall/items/${soup}/claim`, {
        method: "POST",
        token: ana.token,
      })
    ).json()) as Ticket;
    expect((await wallOf(wallId)).items[0]?.available).toBe(0);

    await db
      .update(schema.wallUnits)
      .set({ heldUntil: new Date(Date.now() - 1000) })
      .where(eq(schema.wallUnits.id, ticket.id));
    expect((await wallOf(wallId)).items[0]?.available).toBe(1);
    expect(
      (
        await json<{ tickets: Ticket[] }>(
          call("/tickets", { token: ana.token }),
        )
      ).tickets,
    ).toEqual([]);
    const late = await call(`/business/walls/${wallId}/redeem`, {
      token: owner.token,
      body: { code: ticket.code },
    });
    expect(late.status).toBe(410);

    // Someone else can take it, with a code of their own.
    const ben = await person("ben@example.org");
    const again = await call(`/wall/items/${soup}/claim`, {
      method: "POST",
      token: ben.token,
    });
    expect(again.status).toBe(201);
    expect(((await again.json()) as Ticket).id).toBe(ticket.id);
  });
});

describe("a pickup time and a thank-you", () => {
  type Held = Ticket & { pickupAt: string | null; pickupUntil: string | null };
  type PickedUp = {
    id: string;
    hasGiver: boolean;
    thanked: { business: string | null; giver: string | null };
  };
  const claimOne = async (itemId: string, token: string) =>
    (await (
      await call(`/wall/items/${itemId}/claim`, { method: "POST", token })
    ).json()) as Held;
  const choose = (id: string, token: string | undefined, at: Date | string) =>
    call(`/tickets/${id}/pickup-time`, {
      method: "PUT",
      token,
      body: { pickupAt: typeof at === "string" ? at : at.toISOString() },
    });

  it("lets someone signed in say when they will collect, within the admin's limit", async () => {
    await saveSettings({
      ownStockEnabled: true,
      holdMinutes: 30,
      pickupTimeMaxMinutes: 120,
      pickupTimeGraceMinutes: 10,
    });
    const { wallId, owner, addItem, stock } = await managedWall();
    const soup = await addItem({ name: "Soup", priceCents: 0 });
    await stock(soup, 2);
    const ana = await person("ana@example.org");
    const ticket = await claimOne(soup, ana.token);
    expect(ticket.pickupAt).toBeNull();
    // About two hours from the claim is the latest they may say.
    const latest = new Date(ticket.pickupUntil ?? 0).getTime();
    expect(Math.abs(latest - (Date.now() + 120 * 60_000))).toBeLessThan(5000);

    const soon = new Date(Date.now() + 90 * 60_000);
    // Only the person holding it, and only a time that can be kept.
    expect((await choose(ticket.id, undefined, soon)).status).toBe(401);
    const ben = await person("ben@example.org");
    expect((await choose(ticket.id, ben.token, soon)).status).toBe(404);
    expect((await choose(ticket.id, ana.token, "five o'clock")).status).toBe(
      400,
    );
    const late = await choose(
      ticket.id,
      ana.token,
      new Date(Date.now() + 200 * 60_000),
    );
    expect(late.status).toBe(400);
    expect(await late.json()).toMatchObject({
      error: "pickup_time_out_of_range",
    });
    expect(
      (await choose(ticket.id, ana.token, new Date(Date.now() - 600_000)))
        .status,
    ).toBe(400);

    const saved = await choose(ticket.id, ana.token, soon);
    expect(saved.status).toBe(200);
    const after = (await saved.json()) as Held;
    expect(after.pickupAt).toBe(soon.toISOString());
    // Held until then and the grace after it, longer than the usual hold.
    expect(new Date(after.expiresAt).getTime()).toBe(
      soon.getTime() + 10 * 60_000,
    );
    // An earlier time never shortens a hold already given.
    const sooner = new Date(Date.now() + 5 * 60_000);
    const changed = (await (
      await choose(ticket.id, ana.token, sooner)
    ).json()) as Held;
    expect(changed.pickupAt).toBe(sooner.toISOString());
    expect(changed.expiresAt).toBe(after.expiresAt);

    // The business sees when, beside the hold.
    const seen = await json<{
      walls: { id: string; holds: { id: string; pickupAt: string | null }[] }[];
    }>(call("/business", { token: owner.token }));
    expect(
      seen.walls.find((wall) => wall.id === wallId)?.holds[0],
    ).toMatchObject({ id: ticket.id, pickupAt: sooner.toISOString() });

    // Given back, the next person starts with no time chosen.
    await call(`/tickets/${ticket.id}`, { method: "DELETE", token: ana.token });
    const [unit] = await db
      .select({ pickupAt: schema.wallUnits.pickupAt })
      .from(schema.wallUnits)
      .where(eq(schema.wallUnits.id, ticket.id));
    expect(unit?.pickupAt).toBeNull();

    // A guest's hold stays short: no time to choose.
    const visitor = { "x-coverdit-guest": "g".repeat(40) };
    const guestTicket = (await (
      await call(`/wall/items/${soup}/claim`, {
        method: "POST",
        headers: visitor,
      })
    ).json()) as Held;
    expect(guestTicket.pickupUntil).toBeNull();
    expect(
      (
        await call(`/tickets/${guestTicket.id}/pickup-time`, {
          method: "PUT",
          headers: visitor,
          body: { pickupAt: soon.toISOString() },
        })
      ).status,
    ).toBe(403);

    // The admin's switch.
    await saveSettings({ ownStockEnabled: true, pickupTimeEnabled: false });
    const again = await claimOne(soup, ana.token);
    expect(again.pickupUntil).toBeNull();
    expect((await choose(again.id, ana.token, soon)).status).toBe(503);
  });

  it("sends a ready-made thank-you once each to the business and the giver, without a name", async () => {
    await saveSettings({ ownStockEnabled: true });
    const { wallId, owner, addItem, stock } = await managedWall();
    const soup = await addItem({ name: "Soup", priceCents: 500 });
    await stock(soup, 2);
    const giver = await person("giver@example.org");
    const ana = await person("ana@example.org");
    const thank = (id: string, token: string | undefined, body: object) =>
      call(`/tickets/${id}/thanks`, { token, body });
    const mine = async (token = ana.token) =>
      (
        await json<{ pickedUp: PickedUp[] }>(
          call("/tickets/picked-up", { token }),
        )
      ).pickedUp;

    const ticket = await claimOne(soup, ana.token);
    // One of the two was covered by a giver.
    const [gift] = await db
      .insert(schema.gifts)
      .values({
        requestId: crypto.randomUUID(),
        userId: giver.id,
        giftCents: 500,
        tipCents: 0,
        itemId: soup,
        itemName: "Soup",
        status: "paid",
      })
      .returning({ id: schema.gifts.id });
    await db
      .update(schema.wallUnits)
      .set({ giftId: gift?.id })
      .where(eq(schema.wallUnits.id, ticket.id));

    // Not before it is handed over.
    const words = { to: "business", message: "thank_you" };
    expect((await thank(ticket.id, ana.token, words)).status).toBe(404);
    expect(await mine()).toEqual([]);
    await call(`/business/walls/${wallId}/redeem`, {
      token: owner.token,
      body: { code: ticket.code },
    });
    expect(await mine()).toEqual([
      expect.objectContaining({
        id: ticket.id,
        hasGiver: true,
        thanked: { business: null, giver: null },
      }),
    ]);

    // Only whoever picked it up, and only the ready-made words.
    expect((await thank(ticket.id, undefined, words)).status).toBe(401);
    expect((await thank(ticket.id, giver.token, words)).status).toBe(404);
    expect(
      (
        await thank(ticket.id, ana.token, {
          to: "business",
          message: "Call me on 555 0100",
        })
      ).status,
    ).toBe(400);
    expect(
      (await thank(ticket.id, ana.token, { to: "admin", message: "thank_you" }))
        .status,
    ).toBe(400);

    expect((await thank(ticket.id, ana.token, words)).status).toBe(204);
    const twice = await thank(ticket.id, ana.token, words);
    expect(twice.status).toBe(409);
    expect(await twice.json()).toEqual({ error: "already_thanked" });
    expect(
      (
        await thank(ticket.id, ana.token, {
          to: "giver",
          message: "made_my_day",
        })
      ).status,
    ).toBe(204);
    expect((await mine())[0]?.thanked).toEqual({
      business: "thank_you",
      giver: "made_my_day",
    });

    // The business sees the words beside the hand-over.
    const seen = await json<{
      walls: { id: string; handedOver: { id: string; thanks: string }[] }[];
    }>(call("/business", { token: owner.token }));
    expect(
      seen.walls.find((wall) => wall.id === wallId)?.handedOver[0],
    ).toMatchObject({ id: ticket.id, thanks: "Thank you." });
    // The giver sees them on the gift, and nothing about who sent them.
    const given = await call("/gifts", { token: giver.token });
    const text = await given.text();
    expect(JSON.parse(text).gifts[0].thanks).toEqual(["This made my day."]);
    expect(text).not.toContain("ana@example.org");

    // One the business put up itself has no giver to thank.
    const own = await claimOne(soup, ana.token);
    await call(`/business/walls/${wallId}/redeem`, {
      token: owner.token,
      body: { code: own.code },
    });
    expect((await mine()).find((one) => one.id === own.id)?.hasGiver).toBe(
      false,
    );
    const none = await thank(own.id, ana.token, {
      to: "giver",
      message: "thank_you",
    });
    expect(none.status).toBe(409);
    expect(await none.json()).toEqual({ error: "no_giver" });

    // The admin's switch.
    await saveSettings({ ownStockEnabled: true, thanksEnabled: false });
    expect((await thank(own.id, ana.token, words)).status).toBe(503);
  });
});

describe("claiming without an account", () => {
  const guest = (n: number, ip = "9.9.9.9") => ({
    "x-coverdit-guest": `guest-${n}-${"x".repeat(32)}`,
    "cf-connecting-ip": ip,
  });

  it("holds one item for a phone or browser, for less long, and hands it over by code", async () => {
    const { wallId, owner, addItem, stock } = await managedWall();
    const soup = await addItem({ name: "Soup", priceCents: 0 });
    await stock(soup, 3);
    const claim = `/wall/items/${soup}/claim`;

    // A value too short to be a guest's is treated as signed out.
    expect(
      (
        await call(claim, {
          method: "POST",
          headers: { "x-coverdit-guest": "short" },
        })
      ).status,
    ).toBe(401);
    const made = await call(claim, { method: "POST", headers: guest(1) });
    expect(made.status).toBe(201);
    const ticket = (await made.json()) as Ticket;
    const minutes =
      (new Date(ticket.expiresAt).getTime() - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(28);
    expect(minutes).toBeLessThan(31);
    // Only a hash of the guest's value and address is kept.
    const [unit] = await db
      .select()
      .from(schema.wallUnits)
      .where(eq(schema.wallUnits.id, ticket.id));
    expect(unit?.heldBy).toBeNull();
    expect(unit?.heldByGuest).toMatch(/^[0-9a-f]{64}$/);
    expect(unit?.heldByNet).toMatch(/^[0-9a-f]{64}$/);

    // Their ticket is theirs alone.
    const mine = await json<{ tickets: Ticket[] }>(
      call("/tickets", { headers: guest(1) }),
    );
    expect(mine.tickets).toMatchObject([{ id: ticket.id }]);
    expect(
      (
        await json<{ tickets: Ticket[] }>(
          call("/tickets", { headers: guest(2) }),
        )
      ).tickets,
    ).toEqual([]);
    expect(
      (
        await call(`/tickets/${ticket.id}`, {
          method: "DELETE",
          headers: guest(2),
        })
      ).status,
    ).toBe(404);

    // One at a time, and one a day by default.
    expect(
      (await call(claim, { method: "POST", headers: guest(1) })).status,
    ).toBe(409);
    const done = await call(`/business/walls/${wallId}/redeem`, {
      token: owner.token,
      body: { code: ticket.code },
    });
    expect(done.status).toBe(200);
    expect(
      (await call(claim, { method: "POST", headers: guest(1) })).status,
    ).toBe(429);
    // Someone else on the same connection still can.
    expect(
      (await call(claim, { method: "POST", headers: guest(2) })).status,
    ).toBe(201);
  });

  it("keeps to the admin's switch and limits, and a guest can put an item back", async () => {
    const { addItem, stock } = await managedWall();
    const soup = await addItem({ name: "Soup", priceCents: 0 });
    await stock(soup, 5);
    const claim = `/wall/items/${soup}/claim`;

    await saveSettings({ guestClaimsEnabled: false });
    const off = await call(claim, { method: "POST", headers: guest(1) });
    expect(off.status).toBe(401);
    expect(await off.json()).toEqual({ error: "account_needed" });
    // Someone signed in is not affected.
    const ana = await person("ana@example.org");
    expect(
      (await call(claim, { method: "POST", token: ana.token })).status,
    ).toBe(201);

    await saveSettings({
      guestMaxClaimsPerDay: 5,
      guestMaxClaimsPerNetworkPerDay: 2,
      guestHoldMinutes: 10,
    });
    const first = await call(claim, { method: "POST", headers: guest(1) });
    const ticket = (await first.json()) as Ticket;
    expect(
      (new Date(ticket.expiresAt).getTime() - Date.now()) / 60_000,
    ).toBeLessThan(11);
    expect(
      (
        await call(`/tickets/${ticket.id}`, {
          method: "DELETE",
          headers: guest(1),
        })
      ).status,
    ).toBe(204);
    expect(
      (await call(claim, { method: "POST", headers: guest(1) })).status,
    ).toBe(201);
    expect(
      (await call(claim, { method: "POST", headers: guest(2) })).status,
    ).toBe(201);
    // The connection has had its two; another connection has not.
    expect(
      (await call(claim, { method: "POST", headers: guest(3) })).status,
    ).toBe(429);
    expect(
      (await call(claim, { method: "POST", headers: guest(3, "8.8.8.8") }))
        .status,
    ).toBe(201);
  });

  it("draws a ticket's code as a QR picture, and nothing else", async () => {
    const picture = await call("/qr/k7m2qx");
    expect(picture.status).toBe(200);
    expect(picture.headers.get("content-type")).toBe("image/svg+xml");
    const svg = await picture.text();
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).toContain("<path");
    // The same code always gives the same picture, and another code another.
    expect(await (await call("/qr/K7M2QX")).text()).toBe(svg);
    expect(await (await call("/qr/ABCDEF")).text()).not.toBe(svg);
    for (const bad of ["short", "toolongcode", "ab<d>f", "abc%20ef"]) {
      expect((await call(`/qr/${bad}`)).status, bad).toBe(404);
    }
  });

  it("serves a wall's web page at its link", async () => {
    const asked: string[] = [];
    const response = await app.request(
      "/wall/0b5f6f0e-1111-4222-8333-444455556666",
      {},
      {
        ...env,
        ASSETS: {
          fetch: async (request: Request) => {
            asked.push(new URL(request.url).pathname);
            return new Response("<html>wall</html>");
          },
        },
      },
    );
    expect(await response.text()).toContain("wall");
    expect(asked).toEqual(["/wall"]);
  });
});

describe("when a business hands items over", () => {
  const closed = { open: false, from: null, to: null };
  const allDay = { open: true, from: null, to: null };
  const week = (rule: object) => ({
    mon: rule,
    tue: rule,
    wed: rule,
    thu: rule,
    fri: rule,
    sat: rule,
    sun: rule,
  });
  // Rules that are shut today and open tomorrow, wherever the clock stands.
  const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
  const today = DAYS[new Date().getUTCDay()] as string;
  const shutToday = { ...week(allDay), [today]: closed };
  const save = (wallId: string, token: string, body: unknown) =>
    call(`/business/walls/${wallId}/pickup`, { method: "PUT", token, body });
  type Wall = { pickup: { lines: string[]; note: string; openNow: boolean } };

  it("says any time until the business sets rules, then shows them in words", async () => {
    const { wallId, owner } = await managedWall();
    const wall = () => json<Wall>(call(`/merchants/${wallId}/wall`));
    expect((await wall()).pickup).toEqual({
      lines: ["Any time we are open"],
      note: "",
      openNow: true,
      closesAt: null,
      closesClock: null,
      claimableNow: true,
    });

    const days = {
      ...week({ open: true, from: 14 * 60, to: null }),
      sat: { open: true, from: 9 * 60, to: 12 * 60 },
      sun: closed,
    };
    const saved = await save(wallId, owner.token, {
      days,
      note: "Ask at the counter",
      timeZone: "America/Chicago",
    });
    expect(saved.status).toBe(200);
    const shown = (await wall()).pickup;
    expect(shown.lines).toEqual([
      "Weekdays, after 2:00 PM",
      "Sat, 9:00 AM to 12:00 PM",
    ]);
    expect(shown.note).toBe("Ask at the counter");
    const mine = await json<{ walls: { pickup: { days: object } | null }[] }>(
      call("/business", { token: owner.token }),
    );
    expect(mine.walls[0]?.pickup?.days).toEqual(days);

    // Back to any time.
    expect(
      (
        await call(`/business/walls/${wallId}/pickup`, {
          method: "DELETE",
          token: owner.token,
        })
      ).status,
    ).toBe(204);
    expect((await wall()).pickup.lines).toEqual(["Any time we are open"]);
  });

  it("takes only rules that make sense, and only from the wall's manager", async () => {
    const { wallId, owner } = await managedWall();
    const stranger = await person("stranger@example.org");
    const good = { days: week(allDay), timeZone: "UTC" };
    expect((await save(wallId, stranger.token, good)).status).toBe(404);
    const bad = [
      { days: week(closed) },
      { days: week({ open: true, from: 600, to: 540 }) },
      { days: week({ open: true, from: 1440, to: null }) },
      { days: { mon: allDay } },
      { days: week(allDay), timeZone: "Mars/Olympus" },
      { days: week(allDay), note: "x".repeat(141) },
    ];
    for (const body of bad) {
      expect(
        (await save(wallId, owner.token, body)).status,
        JSON.stringify(body),
      ).toBe(400);
    }
    expect((await save(wallId, owner.token, good)).status).toBe(200);
  });

  it("refuses a claim outside the times, unless an admin has switched that off", async () => {
    const { wallId, owner, addItem, stock } = await managedWall();
    const soup = await addItem({ name: "Soup", priceCents: 500 });
    await stock(soup, 2);
    const neighbor = await person("neighbor@example.org");
    const claim = () =>
      call(`/wall/items/${soup}/claim`, {
        method: "POST",
        token: neighbor.token,
      });
    await save(wallId, owner.token, { days: shutToday, timeZone: "UTC" });
    const wall = await json<Wall>(call(`/merchants/${wallId}/wall`));
    expect(wall.pickup.openNow).toBe(false);
    // The list of places says so too, for "open for pickup now".
    const listed = await json<{
      merchants: { id: string; openNow: boolean }[];
    }>(call("/merchants"));
    expect(listed.merchants.find((one) => one.id === wallId)?.openNow).toBe(
      false,
    );
    const refused = await claim();
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ error: "pickup_closed" });

    // With no time zone the times are shown but never enforced.
    await save(wallId, owner.token, { days: shutToday });
    expect((await claim()).status).toBe(201);

    await save(wallId, owner.token, { days: shutToday, timeZone: "UTC" });
    await db
      .insert(schema.settings)
      .values({
        key: "app",
        value: {
          ...DEFAULT_APP_SETTINGS,
          wall: {
            ...DEFAULT_APP_SETTINGS.wall,
            pickupTimesEnforced: false,
            maxActiveTickets: 5,
            maxClaimsPerDay: 5,
          },
        },
      })
      .onConflictDoUpdate({
        target: schema.settings.key,
        set: {
          value: {
            ...DEFAULT_APP_SETTINGS,
            wall: {
              ...DEFAULT_APP_SETTINGS.wall,
              pickupTimesEnforced: false,
              maxActiveTickets: 5,
              maxClaimsPerDay: 5,
            },
          },
        },
      });
    expect((await claim()).status).toBe(201);
  });

  it("never gives a ticket that outlasts pickup, signed in or as a guest", async () => {
    const { wallId, owner, addItem, stock } = await managedWall();
    const soup = await addItem({ name: "Soup", priceCents: 500 });
    await stock(soup, 3);
    const neighbor = await person("neighbor@example.org");
    const guest = { "x-coverdit-guest": "g".repeat(40) };
    const asNeighbor = () =>
      call(`/wall/items/${soup}/claim`, {
        method: "POST",
        token: neighbor.token,
      });
    const asGuest = () =>
      call(`/wall/items/${soup}/claim`, { method: "POST", headers: guest });
    const rules = (lastClaimMinutes: number) =>
      db
        .insert(schema.settings)
        .values({
          key: "app",
          value: {
            ...DEFAULT_APP_SETTINGS,
            wall: { ...DEFAULT_APP_SETTINGS.wall, lastClaimMinutes },
          },
        })
        .onConflictDoUpdate({
          target: schema.settings.key,
          set: {
            value: {
              ...DEFAULT_APP_SETTINGS,
              wall: { ...DEFAULT_APP_SETTINGS.wall, lastClaimMinutes },
            },
          },
        });
    // Pickup ends five minutes from now. Too close to midnight to say so: skip.
    const clock = new Date();
    const minute = clock.getUTCHours() * 60 + clock.getUTCMinutes();
    if (minute + 6 >= 1440) return;
    const ends = minute + 5;
    await save(wallId, owner.token, {
      days: week({ open: true, from: null, to: ends }),
      timeZone: "UTC",
    });
    type Open = {
      pickup: { openNow: boolean; closesAt: string; claimableNow: boolean };
    };
    const seen = await json<Open>(call(`/merchants/${wallId}/wall`));
    expect(seen.pickup).toMatchObject({ openNow: true, claimableNow: false });
    const closes = new Date(seen.pickup.closesAt).getTime();
    expect(closes - Date.now()).toBeLessThanOrEqual(5 * 60_000);

    // With ten minutes asked for and five left, nobody gets a ticket.
    for (const claim of [asNeighbor, asGuest]) {
      const refused = await claim();
      expect(refused.status).toBe(409);
      expect(await refused.json()).toMatchObject({ error: "pickup_closing" });
    }
    // Allowed right up to the end, a ticket still stops when pickup does.
    await rules(0);
    for (const claim of [asNeighbor, asGuest]) {
      const made = await claim();
      expect(made.status).toBe(201);
      const ticket = (await made.json()) as { expiresAt: string };
      expect(new Date(ticket.expiresAt).getTime()).toBeLessThanOrEqual(closes);
    }
  });
});

describe("how many a business will take in a day", () => {
  type Item = {
    id: string;
    coverLimitPerDay: number | null;
    coverLeftToday: number | null;
  };
  const give = (token: string, itemId: string, quantity: number, id?: string) =>
    call("/gifts", {
      token,
      body: {
        requestId: id ?? crypto.randomUUID(),
        giftCents: 500 * quantity,
        tipPercent: 0,
        itemId,
        quantity,
      },
    });
  const shown = async (wallId: string, itemId: string) =>
    (
      await json<{ items: Item[] }>(call(`/merchants/${wallId}/wall`))
    ).items.find((item) => item.id === itemId);

  it("stops givers at the business's number for the day, and counts a gift being paid", async () => {
    await saveSettings();
    // Each payment started gets its own id, as it would from Stripe.
    let made = 0;
    createIntent.mockImplementation(async () => {
      made += 1;
      return { id: `pi_day_${made}`, client_secret: `pi_day_${made}_secret` };
    });
    const { wallId, owner, addItem } = await managedWall();
    const soup = await addItem({
      name: "Soup",
      priceCents: 500,
      coverLimitPerDay: 3,
    });
    const giver = await person("giver@example.org");
    expect(await shown(wallId, soup)).toMatchObject({
      coverLimitPerDay: 3,
      coverLeftToday: 3,
    });

    // Two started: their places are kept while the giver pays.
    const attempt = crypto.randomUUID();
    expect((await give(giver.token, soup, 2, attempt)).status).toBe(201);
    // Stripe is told what the money is for and who gave it, for the books.
    const sentToStripe = createIntent.mock.calls.at(-1)?.[0];
    expect(sentToStripe.description).toMatch(/^Coverdit gift: 2 × Soup at \S/);
    expect(sentToStripe.metadata).toMatchObject({
      giftFor: "item",
      item: "Soup",
      quantity: "2",
      businessId: wallId,
      giverEmail: "giver@example.org",
    });
    expect(sentToStripe.metadata.business).toBeTruthy();
    expect((await shown(wallId, soup))?.coverLeftToday).toBe(1);
    // Trying the same payment again is not counted against itself.
    expect((await give(giver.token, soup, 2, attempt)).status).toBe(201);
    // Two more is one too many; one more fits.
    const over = await give(giver.token, soup, 2);
    expect(over.status).toBe(409);
    expect(await over.json()).toEqual({ error: "cover_limit", left: 1 });
    expect((await give(giver.token, soup, 1)).status).toBe(201);
    expect((await give(giver.token, soup, 1)).status).toBe(409);
    expect((await shown(wallId, soup))?.coverLeftToday).toBe(0);

    // A gift started long ago and never paid gives its places back.
    await db
      .update(schema.gifts)
      .set({ createdAt: new Date(Date.now() - 3_600_000) })
      .where(eq(schema.gifts.requestId, attempt));
    expect((await shown(wallId, soup))?.coverLeftToday).toBe(2);
    // One paid yesterday does not count today; one paid today does.
    await db
      .update(schema.gifts)
      .set({ status: "paid", paidAt: new Date(Date.now() - 2 * 86_400_000) })
      .where(eq(schema.gifts.requestId, attempt));
    expect((await shown(wallId, soup))?.coverLeftToday).toBe(2);
    await db
      .update(schema.gifts)
      .set({ paidAt: new Date() })
      .where(eq(schema.gifts.requestId, attempt));
    expect((await shown(wallId, soup))?.coverLeftToday).toBe(0);

    // The business sees the same count, and can change or lift the limit. A
    // page from before limits leaves it alone.
    type Mine = { walls: { items: Item[] }[] };
    const mine = async () =>
      (
        await json<Mine>(call("/business", { token: owner.token }))
      ).walls[0]?.items.find((item) => item.id === soup);
    expect(await mine()).toMatchObject({
      coverLimitPerDay: 3,
      coverLeftToday: 0,
    });
    const change = (body: object) =>
      call(`/business/items/${soup}`, {
        method: "PUT",
        token: owner.token,
        body: { name: "Soup", priceCents: 500, ...body },
      });
    expect((await change({})).status).toBe(200);
    expect((await mine())?.coverLimitPerDay).toBe(3);
    expect((await change({ coverLimitPerDay: 0 })).status).toBe(400);
    expect((await change({ coverLimitPerDay: null })).status).toBe(200);
    expect(await mine()).toMatchObject({
      coverLimitPerDay: null,
      coverLeftToday: null,
    });
    expect((await give(giver.token, soup, 2)).status).toBe(201);

    // With the switch off, a limit is ignored.
    await change({ coverLimitPerDay: 1 });
    expect((await give(giver.token, soup, 2)).status).toBe(409);
    await saveSettings({ coverLimitsEnabled: false });
    expect((await give(giver.token, soup, 2)).status).toBe(201);
    expect((await shown(wallId, soup))?.coverLimitPerDay).toBeNull();
  });
});

describe("the places on the Give tab", () => {
  type Places = {
    places: {
      id: string;
      name: string;
      ready: boolean;
      logoUrl: string | null;
    }[];
  };
  const list = () => json<Places>(call("/give/places"));

  it("offers approved places with something to cover, and shows the rest as coming soon", async () => {
    const { wallId, addItem, owner } = await managedWall("Ready Cafe");
    const soup = await addItem({ name: "Soup", priceCents: 500 });
    // Approved, but only a free item: nothing for a giver to pay for.
    const empty = await managedWall("Empty Diner");
    await empty.addItem({ name: "Water", priceCents: 0 });
    const waiting = await business("Waiting Bakery", false);
    const hidden = await business("Hidden Shop", false);
    await db
      .update(schema.signups)
      .set({ hiddenAt: new Date() })
      .where(eq(schema.signups.id, hidden));
    const free = await business("Free Pantry", false);
    await db
      .update(schema.signups)
      .set({ organizationType: "gives_for_free" })
      .where(eq(schema.signups.id, free));

    const first = (await list()).places;
    expect(first.map((p) => [p.name, p.ready])).toEqual([
      ["Ready Cafe", true],
      ["Empty Diner", false],
      ["Waiting Bakery", false],
    ]);
    expect(first.every((p) => p.logoUrl === null)).toBe(true);
    expect(first.find((p) => p.id === waiting)).toBeTruthy();

    // A place that is coming soon shows its logo, from its own address. A
    // hidden one's logo is not served, nor one that gives for free.
    const logo = { logoData: btoa("picture"), logoType: "image/png" };
    await db.update(schema.signups).set(logo);
    const address = `/give/places/${waiting}/logo`;
    expect((await list()).places.find((p) => p.id === waiting)?.logoUrl).toBe(
      address,
    );
    expect((await list()).places.find((p) => p.id === wallId)?.logoUrl).toBe(
      `/partners/${wallId}/logo`,
    );
    const picture = await call(address);
    expect(picture.status).toBe(200);
    expect(picture.headers.get("content-type")).toBe("image/png");
    expect(await picture.text()).toBe("picture");
    expect((await call(`/give/places/${hidden}/logo`)).status).toBe(404);
    expect((await call(`/give/places/${free}/logo`)).status).toBe(404);

    // A paused item is not something to cover.
    await call(`/business/items/${soup}`, {
      method: "PUT",
      token: owner.token,
      body: { name: "Soup", priceCents: 500, active: false },
    });
    expect((await list()).places.find((p) => p.id === wallId)?.ready).toBe(
      false,
    );

    // With the switch off, only places that are ready are listed.
    const value = {
      ...DEFAULT_APP_SETTINGS,
      business: { ...DEFAULT_APP_SETTINGS.business, comingSoonOnGive: false },
    };
    await db
      .insert(schema.settings)
      .values({ key: "app", value })
      .onConflictDoUpdate({ target: schema.settings.key, set: { value } });
    expect((await list()).places).toEqual([]);
    expect((await call(address)).status).toBe(404);
  });
});

describe("covering an item", () => {
  const paid = (giftId: string, event = "evt_1") =>
    hook({
      id: event,
      type: "payment_intent.succeeded",
      data: { object: { id: "pi_1", metadata: { giftId } } },
    });

  it("lets a gift not tied to a place go to a city with an approved business, or anywhere", async () => {
    await saveSettings();
    await business("Corner Cafe");
    await business("Second Cafe");
    const waiting = await business("Waiting Bakery", false);
    await db
      .update(schema.signups)
      .set({ city: "Macon" })
      .where(eq(schema.signups.id, waiting));
    const cities = () =>
      json<{ cities: object[] }>(call("/give/cities")).then((b) => b.cities);
    // Each city once, and only where an approved business is.
    expect(await cities()).toEqual([{ city: "Atlanta", state: "GA" }]);

    const giver = await person("giver@example.org");
    await db
      .update(schema.users)
      .set({ name: "Rosa Diaz" })
      .where(eq(schema.users.email, "giver@example.org"));
    const give = (body: object) =>
      call("/gifts", {
        token: giver.token,
        body: {
          requestId: crypto.randomUUID(),
          tipPercent: 0,
          giftCents: 1000,
          ...body,
        },
      });
    type Made = { giftId: string; area: string | null };
    createIntent.mockImplementation(async () => {
      const id = `pi_${createIntent.mock.calls.length}`;
      return { id, client_secret: `${id}_secret` };
    });
    expect((await json<Made>(give({}))).area).toBeNull();
    expect(createIntent.mock.calls.at(-1)?.[0]).toMatchObject({
      description: "Coverdit gift: any amount, anywhere",
      metadata: { giftFor: "anywhere" },
    });
    expect(createIntent.mock.calls.at(-1)?.[0].metadata).not.toHaveProperty(
      "city",
    );
    const macon = await give({ area: { city: "Macon", state: "GA" } });
    expect(macon.status).toBe(422);
    expect(await macon.json()).toEqual({ error: "city_not_available" });

    // Typed in any case, it is kept as the business spells it.
    const made = await json<Made>(
      give({ area: { city: "atlanta", state: "ga" } }),
    );
    expect(made.area).toBe("Atlanta, GA");
    expect(createIntent.mock.calls.at(-1)?.[0]).toMatchObject({
      description: "Coverdit gift: any amount, for Atlanta, GA",
      metadata: { giftFor: "city", city: "Atlanta, GA" },
    });
    // Who gave is in the details, never in the description the giver's own
    // Stripe receipt shows.
    const details = createIntent.mock.calls.at(-1)?.[0].metadata;
    expect(details.giverEmail).toContain("@");
    expect(details.giverId).toMatch(/^[0-9a-f-]{36}$/);

    sent.length = 0;
    await hook({
      id: "evt_city",
      type: "payment_intent.succeeded",
      data: {
        object: {
          id: `pi_${createIntent.mock.calls.length}`,
          metadata: { giftId: made.giftId },
        },
      },
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.text).toContain("Thanks, Rosa.");
    expect(sent[0]?.text).toContain(
      "Your gift has been received. We will apply it first come, first served to a person in need in Atlanta, GA.",
    );
    const mine = await json<{ gifts: { id: string; area: string | null }[] }>(
      call("/gifts", { token: giver.token }),
    );
    expect(mine.gifts).toMatchObject([
      { id: made.giftId, area: "Atlanta, GA" },
    ]);

    // With the choice switched off, no city is offered or taken.
    const value = {
      ...DEFAULT_APP_SETTINGS,
      payments: {
        ...DEFAULT_APP_SETTINGS.payments,
        enabled: true,
        cityChoiceEnabled: false,
      },
    };
    await db
      .insert(schema.settings)
      .values({ key: "app", value })
      .onConflictDoUpdate({ target: schema.settings.key, set: { value } });
    expect(await cities()).toEqual([]);
    expect(
      (await give({ area: { city: "Atlanta", state: "GA" } })).status,
    ).toBe(422);
  });

  it("charges the business's price and puts the items up only once Stripe has the money", async () => {
    await saveSettings();
    const { wallId, owner, addItem } = await managedWall();
    const coffee = await addItem({ name: "Coffee", priceCents: 300 });
    const free = await addItem({ name: "Soup", priceCents: 0 });
    const giver = await person("giver@example.org");
    const give = (body: object) =>
      call("/gifts", {
        token: giver.token,
        body: {
          requestId: crypto.randomUUID(),
          tipPercent: 10,
          itemId: coffee,
          quantity: 2,
          giftCents: 600,
          ...body,
        },
      });

    // Not what the wall says, something free, or something that is not there.
    const stale = await give({ giftCents: 500 });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toEqual({
      error: "price_changed",
      priceCents: 300,
    });
    expect((await give({ itemId: free, giftCents: 0 })).status).toBe(404);
    expect((await give({ itemId: crypto.randomUUID() })).status).toBe(404);
    expect((await give({ quantity: 11, giftCents: 3300 })).status).toBe(400);

    const made = await give({});
    expect(made.status).toBe(201);
    const { giftId, totalCents } = (await made.json()) as {
      giftId: string;
      totalCents: number;
    };
    expect(totalCents).toBe(711);
    expect(createIntent.mock.calls[0]?.[0]).toMatchObject({ amount: 711 });
    expect((await wallOf(wallId)).items[0]?.available).toBe(0);

    sent.length = 0;
    await paid(giftId);
    expect((await wallOf(wallId)).items[0]?.available).toBe(2);
    // The giver is emailed a receipt: what, where and every line of the total.
    // The business is told too, in an email of its own.
    expect(sent).toHaveLength(2);
    expect(sent[1]?.subject).toBe("2 × Coffee was covered at Corner Cafe");
    expect(sent[0]).toMatchObject({
      to: "giver@example.org",
      subject: "Your receipt: 2 × Coffee at Corner Cafe",
    });
    expect(sent[0]?.text).toContain("2 × Coffee: $6.00");
    expect(sent[0]?.text).toContain("Extra to help run Coverdit: $0.60");
    expect(sent[0]?.text).toContain("Total paid: $7.11");
    expect(sent[0]?.text).toContain(
      `Reference ${giftId.slice(0, 8).toUpperCase()}`,
    );
    expect(sent[0]?.html).toContain("$7.11");
    // Stripe sending the same news again adds nothing, and no second receipt.
    await paid(giftId, "evt_2");
    expect((await wallOf(wallId)).items[0]?.available).toBe(2);
    expect(sent).toHaveLength(2);
    expect(
      (await json<{ gifts: object[] }>(call("/gifts", { token: giver.token })))
        .gifts,
    ).toMatchObject([{ itemName: "Coffee", quantity: 2, giftCents: 600 }]);

    // The business cannot take away what a giver paid for, or remove the item.
    await call(`/business/items/${coffee}/stock`, {
      method: "PUT",
      token: owner.token,
      body: { count: 0 },
    });
    expect((await wallOf(wallId)).items[0]?.available).toBe(2);
    const remove = await call(`/business/items/${coffee}`, {
      method: "DELETE",
      token: owner.token,
    });
    expect(remove.status).toBe(409);

    // Paused, it can still be claimed but not covered again.
    await call(`/business/items/${coffee}`, {
      method: "PUT",
      token: owner.token,
      body: { name: "Coffee", priceCents: 300, active: false },
    });
    expect(
      (await wallOf(wallId)).items.find((item) => item.id === coffee),
    ).toMatchObject({ name: "Coffee", active: false, available: 2 });
    expect((await give({})).status).toBe(404);
  });

  it("takes refunded items off the wall, except one already claimed", async () => {
    await saveSettings();
    const { wallId, addItem } = await managedWall();
    const coffee = await addItem({ name: "Coffee", priceCents: 300 });
    const giver = await person("giver@example.org");
    const { giftId } = await json<{ giftId: string }>(
      call("/gifts", {
        token: giver.token,
        body: {
          requestId: crypto.randomUUID(),
          tipPercent: 0,
          itemId: coffee,
          quantity: 2,
          giftCents: 600,
        },
      }),
    );
    await paid(giftId);
    const ana = await person("ana@example.org");
    await call(`/wall/items/${coffee}/claim`, {
      method: "POST",
      token: ana.token,
    });

    await hook({
      id: "evt_3",
      type: "charge.refunded",
      data: { object: { refunded: true, payment_intent: "pi_1" } },
    });
    expect((await wallOf(wallId)).items[0]?.available).toBe(0);
    expect(
      (
        await json<{ tickets: Ticket[] }>(
          call("/tickets", { token: ana.token }),
        )
      ).tickets,
    ).toHaveLength(1);
  });

  it("still takes a gift of any amount, with nothing on a wall", async () => {
    await saveSettings();
    const { wallId, addItem } = await managedWall();
    await addItem({ name: "Coffee", priceCents: 300 });
    const giver = await person("giver@example.org");
    const { giftId } = await json<{ giftId: string }>(
      call("/gifts", {
        token: giver.token,
        body: {
          requestId: crypto.randomUUID(),
          tipPercent: 0,
          giftCents: 2500,
        },
      }),
    );
    await paid(giftId);
    expect((await wallOf(wallId)).merchant.available).toBe(0);
    expect(
      (await json<{ gifts: object[] }>(call("/gifts", { token: giver.token })))
        .gifts,
    ).toMatchObject([{ itemName: null, quantity: 1, status: "paid" }]);
  });
});

describe("an admin naming who manages a wall", () => {
  it("adds and removes an existing app account, and writes it down", async () => {
    const setup = await call("/admin/api/setup", {
      body: {
        email: ADMIN,
        password: "a long enough password",
        setupCode: env.ADMIN_SETUP_CODE,
      },
    });
    const cookie = (setup.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    const wallId = await business("Corner Cafe");
    const owner = await person("owner@example.org");
    const path = `/admin/api/signups/${wallId}/managers`;
    type Managers = { managers: { userId: string; emailChecked: boolean }[] };

    expect((await call(path)).status).toBe(401);
    expect(
      (
        await call(
          "/admin/api/signups/0b5f6f0e-1111-4222-8333-444455556666/managers",
          { cookie, body: { email: "nobody@example.org" } },
        )
      ).status,
    ).toBe(404);
    const added = await call(path, {
      cookie,
      body: { email: "Owner@Example.org" },
    });
    expect(added.status).toBe(200);
    // A password-only account: nobody has checked the email.
    expect(((await added.json()) as Managers).managers).toEqual([
      {
        userId: owner.id,
        email: "owner@example.org",
        name: null,
        role: "admin",
        emailChecked: false,
      },
    ]);
    expect(
      (await json<Managed>(call("/business", { token: owner.token }))).walls,
    ).toHaveLength(1);

    const removed = await call(`${path}/${owner.id}`, {
      method: "DELETE",
      cookie,
    });
    expect(((await removed.json()) as Managers).managers).toEqual([]);
    expect(
      (await json<Managed>(call("/business", { token: owner.token }))).walls,
    ).toEqual([]);

    const audit = await json<{ entries: { action: string }[] }>(
      call("/admin/api/audit", { cookie }),
    );
    const actions = audit.entries.map((entry) => entry.action);
    expect(actions).toContain("wall_manager_added");
    expect(actions).toContain("wall_manager_removed");
  });

  it("will not delete a business while a giver's item is waiting on its wall", async () => {
    await saveSettings();
    await db.delete(schema.admins);
    const setup = await call("/admin/api/setup", {
      body: {
        email: ADMIN,
        password: "a long enough password",
        setupCode: env.ADMIN_SETUP_CODE,
      },
    });
    const cookie = (setup.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    const { wallId, addItem } = await managedWall();
    const coffee = await addItem({ name: "Coffee", priceCents: 300 });
    const giver = await person("giver@example.org");
    const { giftId } = await json<{ giftId: string }>(
      call("/gifts", {
        token: giver.token,
        body: {
          requestId: crypto.randomUUID(),
          tipPercent: 0,
          itemId: coffee,
          giftCents: 300,
        },
      }),
    );
    await hook({
      id: "evt_9",
      type: "payment_intent.succeeded",
      data: { object: { id: "pi_1", metadata: { giftId } } },
    });
    const remove = () =>
      call(`/admin/api/signups/${wallId}`, { method: "DELETE", cookie });
    expect((await remove()).status).toBe(409);
    await db
      .update(schema.wallUnits)
      .set({ status: "redeemed" })
      .where(eq(schema.wallUnits.giftId, giftId));
    expect((await remove()).status).toBe(200);
    // The gift stays in the books.
    expect(await db.select().from(schema.gifts)).toHaveLength(1);
  });
});

describe("a business getting started", () => {
  const adminCookie = async () => {
    const setup = await call("/admin/api/setup", {
      body: {
        email: ADMIN,
        password: "a long enough password",
        setupCode: env.ADMIN_SETUP_CODE,
      },
    });
    // The admin account outlives one test, so sign in when it is already there.
    const entry = setup.ok
      ? setup
      : await call("/admin/api/login", {
          body: { email: ADMIN, password: "a long enough password" },
        });
    return (entry.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
  };
  const signUp = (token?: string, organizationType = "one_location") =>
    call("/signups", {
      token,
      body: {
        kind: "organization",
        email: "shop@example.org",
        organizationName: "Corner Grocer",
        organizationType,
        contactName: "Sam",
        address: "230 Auburn Ave NE",
        city: "Atlanta",
        state: "GA",
        postalCode: "30303",
        category: "grocery",
      },
    });
  type Mine = {
    walls: {
      id: string;
      kind: string;
      live: boolean;
      checklist: { id: string; done: boolean }[];
      items?: {
        id: string;
        priceCents: number;
        pricePending: boolean;
        interested: number;
      }[];
    }[];
    pending: { id: string; name: string }[];
  };
  const mine = (token: string) => json<Mine>(call("/business", { token }));

  it("lets an admin send the getting-started email again, with a new code when one is needed", async () => {
    const cookie = await adminCookie();
    const resend = (id: string, withCookie = cookie) =>
      call(`/admin/api/signups/${id}/onboarding-email`, {
        cookie: withCookie,
        body: {},
      });
    const codeIn = (text: string) =>
      /code: ([A-Z2-9]{4})-([A-Z2-9]{4})/.exec(text)?.slice(1).join("") ?? "";

    // Signed out, so the first email carries a code.
    await signUp();
    const [row] = await db.select().from(schema.signups);
    const id = row?.id ?? "";
    const first = codeIn(sent[0]?.text ?? "");
    expect(first).toHaveLength(8);
    expect((await resend(id, "")).status).toBe(401);
    expect((await resend(crypto.randomUUID())).status).toBe(404);

    sent.length = 0;
    const again = await json<{ emailed: boolean; code: string | null }>(
      resend(id),
    );
    expect(again).toMatchObject({ emailed: true, code: null });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.to).toBe("shop@example.org");
    const second = codeIn(sent[0]?.text ?? "");
    expect(second).toHaveLength(8);
    expect(second).not.toBe(first);
    // The earlier code stops working; the new one sets up the sign-in.
    const redeem = (code: string) =>
      call("/auth/invite", {
        body: { email: "shop@example.org", code, password: "correct horse" },
      });
    expect((await redeem(first)).status).not.toBe(200);
    expect((await redeem(second)).status).toBe(200);
    // The code is never written to the audit log.
    const audit = JSON.stringify(
      await json(call("/admin/api/audit", { cookie })),
    );
    expect(audit).toContain("onboarding_email_resent");
    expect(audit).not.toContain(second);

    // Someone now signs in for the business: the email is a plain reminder.
    sent.length = 0;
    await resend(id);
    expect(sent[0]?.text).not.toMatch(/code: /);
    expect(sent[0]?.text).toContain("https://coverdit.org/manage");
    // Once approved, it is the "you are approved" email.
    await call(`/admin/api/signups/${id}/approve`, { cookie, body: {} });
    sent.length = 0;
    await resend(id);
    expect(sent[0]?.subject).toContain("approved");
  });

  it("shows the admin the new code once when the email cannot be sent", async () => {
    const cookie = await adminCookie();
    await signUp();
    const [row] = await db.select().from(schema.signups);
    const response = await app.request(
      `/admin/api/signups/${row?.id}/onboarding-email`,
      {
        method: "POST",
        headers: { "content-type": "application/json", cookie },
        body: "{}",
      },
      { ...env, EMAIL: undefined },
    );
    const body = (await response.json()) as {
      emailed: boolean;
      code: string | null;
    };
    expect(body.emailed).toBe(false);
    expect(body.code).toMatch(/^[A-Z2-9]{8}$/);
  });

  it("lets an admin correct a mistyped email, so the email can go out again", async () => {
    const cookie = await adminCookie();
    await signUp();
    const [row] = await db.select().from(schema.signups);
    const id = row?.id ?? "";
    // As if it had been typed wrong before such slips were refused.
    await db.update(schema.signups).set({ email: "shop@example.con" });
    await db.update(schema.wallInvites).set({ email: "shop@example.con" });
    const change = (email: string, withCookie = cookie, to = id) =>
      call(`/admin/api/signups/${to}/email`, {
        cookie: withCookie,
        body: { email },
      });

    expect((await change("shop@example.com", "")).status).toBe(401);
    expect((await change("shop@example.cmo")).status).toBe(400);
    expect(
      (await change("shop@example.com", cookie, crypto.randomUUID())).status,
    ).toBe(404);
    expect((await change("Shop@Example.com")).status).toBe(200);
    const [after] = await db.select().from(schema.signups);
    expect(after?.email).toBe("shop@example.com");
    // The code waiting for the wrong address is gone.
    expect(await db.select().from(schema.wallInvites)).toHaveLength(0);

    sent.length = 0;
    const again = await json<{ emailed: boolean; email: string }>(
      call(`/admin/api/signups/${id}/onboarding-email`, { cookie, body: {} }),
    );
    expect(again).toMatchObject({ emailed: true, email: "shop@example.com" });
    expect(sent[0]?.to).toBe("shop@example.com");
    const [invite] = await db.select().from(schema.wallInvites);
    expect(invite?.email).toBe("shop@example.com");
  });

  it("will not give a sign-up an email another sign-up of its kind uses", async () => {
    const cookie = await adminCookie();
    await signUp();
    await db.update(schema.signups).set({ email: "first@example.org" });
    await signUp();
    const [first] = await db
      .select()
      .from(schema.signups)
      .where(eq(schema.signups.email, "first@example.org"));
    const response = await call(`/admin/api/signups/${first?.id}/email`, {
      cookie,
      body: { email: "shop@example.org" },
    });
    expect(response.status).toBe(409);
  });

  it("shows an admin a new code without emailing, unless someone already signs in", async () => {
    const cookie = await adminCookie();
    const show = (id: string) =>
      json<{ emailed: boolean; code: string | null; hasManager: boolean }>(
        call(`/admin/api/signups/${id}/onboarding-email`, {
          cookie,
          body: { showCode: true },
        }),
      );
    await signUp();
    const [row] = await db.select().from(schema.signups);
    const id = row?.id ?? "";
    sent.length = 0;

    const shown = await show(id);
    expect(shown).toMatchObject({ emailed: false, hasManager: false });
    expect(shown.code).toMatch(/^[A-Z2-9]{8}$/);
    expect(sent).toHaveLength(0);
    // Never in the audit log.
    const log = await db.select().from(schema.auditLog);
    expect(JSON.stringify(log)).not.toContain(shown.code ?? "x");

    // The code sets up the sign-in; after that there is none to show.
    const redeemed = await call("/auth/invite", {
      body: {
        email: "shop@example.org",
        code: shown.code,
        password: "correct horse",
      },
    });
    expect(redeemed.status).toBe(200);
    expect(await show(id)).toMatchObject({ code: null, hasManager: true });
    expect(sent).toHaveLength(0);
  });

  it("hands an item an admin set up over to the business once it sets a price", async () => {
    const cookie = await adminCookie();
    const owner = await person("priced@example.org");
    expect((await signUp(owner.token)).status).toBe(200);
    const id = (await mine(owner.token)).walls[0]?.id as string;
    await call(`/admin/api/signups/${id}/approve`, { method: "POST", cookie });

    const made = await call(`/admin/api/signups/${id}/items`, {
      cookie,
      body: { name: "Soup" },
    });
    expect(made.status).toBe(201);
    const { id: itemId } = await json<{ id: string }>(Promise.resolve(made));

    // The business is told it has no price; the public sees nothing, and
    // nobody can pay for it.
    const before = (await mine(owner.token)).walls[0]?.items ?? [];
    expect(before).toMatchObject([
      { id: itemId, priceCents: 0, pricePending: true },
    ]);
    type Shown = {
      items: { id: string }[];
      hoped: { id: string; interested: number; mine: boolean }[];
    };
    const shown = (token?: string, headers?: Record<string, string>) =>
      json<Shown>(call(`/merchants/${id}/wall`, { token, headers }));
    expect((await shown()).items).toEqual([]);

    // It is shown apart, as something anyone can ask for. Each account counts
    // once, and so does each phone or browser with none; it can be taken back.
    expect((await shown()).hoped).toMatchObject([
      { id: itemId, interested: 0, mine: false },
    ]);
    const giver = await person("would-cover@example.org");
    const ask = (method: string, token?: string) =>
      call(`/wall/items/${itemId}/interest`, { method, token });
    expect((await ask("POST")).status).toBe(401);
    const guest = { "x-coverdit-guest": "h".repeat(40) };
    const guestAsk = (method: string) =>
      call(`/wall/items/${itemId}/interest`, { method, headers: guest });
    expect(await json(guestAsk("POST"))).toEqual({ interested: 1, mine: true });
    expect(await json(guestAsk("POST"))).toEqual({ interested: 1, mine: true });
    expect((await shown(undefined, guest)).hoped).toMatchObject([
      { interested: 1, mine: true },
    ]);
    // The Give list says the place has something to ask about.
    const listed = await json<{ places: { id: string; hoped: number }[] }>(
      call("/give/places"),
    );
    expect(listed.places.find((place) => place.id === id)).toMatchObject({
      ready: false,
      hoped: 1,
    });
    expect(await json(guestAsk("DELETE"))).toEqual({
      interested: 0,
      mine: false,
    });
    // An admin can keep asking to people with an account.
    await saveSettings({ itemInterestGuests: false });
    expect((await guestAsk("POST")).status).toBe(401);
    await saveSettings({ itemInterestGuests: true });
    expect(await json(ask("POST", giver.token))).toEqual({
      interested: 1,
      mine: true,
    });
    expect(await json(ask("POST", giver.token))).toEqual({
      interested: 1,
      mine: true,
    });
    expect((await shown(giver.token)).hoped).toMatchObject([
      { interested: 1, mine: true },
    ]);
    expect((await shown()).hoped).toMatchObject([
      { interested: 1, mine: false },
    ]);
    // The business is told how many, never who.
    const told = (await mine(owner.token)).walls[0]?.items ?? [];
    expect(told).toMatchObject([{ interested: 1 }]);
    expect(JSON.stringify(told)).not.toContain("would-cover");
    expect(await json(ask("DELETE", giver.token))).toEqual({
      interested: 0,
      mine: false,
    });
    await ask("POST", giver.token);

    // The business saves it with a price: now it is on the wall and its own.
    expect(
      (
        await call(`/business/items/${itemId}`, {
          method: "PUT",
          token: owner.token,
          body: { name: "Soup", priceCents: 600 },
        })
      ).status,
    ).toBe(200);
    expect((await mine(owner.token)).walls[0]?.items).toMatchObject([
      { id: itemId, priceCents: 600, pricePending: false },
    ]);
    expect((await shown()).items).toMatchObject([{ id: itemId }]);
    // With a price it is an ordinary item: nothing left to ask for.
    expect((await shown()).hoped).toEqual([]);
    expect((await ask("POST", giver.token)).status).toBe(404);

    // From here an admin no longer changes or removes it.
    expect(
      (
        await call(`/admin/api/items/${itemId}`, {
          method: "PUT",
          cookie,
          body: { name: "Changed" },
        })
      ).status,
    ).toBe(409);
    expect(
      (await call(`/admin/api/items/${itemId}`, { method: "DELETE", cookie }))
        .status,
    ).toBe(409);
  });

  it("holds what givers paid for until the business has a payout account, when an admin says so", async () => {
    const id = await business("Held Cafe");
    const [item] = await db
      .insert(schema.wallItems)
      .values({ signupId: id, name: "Soup", priceCents: 600 })
      .returning({ id: schema.wallItems.id });
    const itemId = item?.id as string;
    // One the business put up itself, and two an admin's gift paid for.
    await db.insert(schema.wallUnits).values([
      { itemId, status: "available" },
      { itemId, status: "available", payCents: 600 },
      { itemId, status: "available", payCents: 600 },
    ]);
    type Shown = { items: { available: number; heldForPayout: number }[] };
    const shown = () => json<Shown>(call(`/merchants/${id}/wall`));
    const onMap = async () =>
      (
        await json<{ merchants: { id: string; available: number }[] }>(
          call("/merchants"),
        )
      ).merchants.find((one) => one.id === id)?.available;
    const first = await person("held-first@example.org");
    const second = await person("held-second@example.org");
    const claim = (who: { token: string }) =>
      call(`/wall/items/${itemId}/claim`, { method: "POST", token: who.token });

    // Off, as it starts: everything can be claimed.
    expect((await shown()).items).toMatchObject([
      { available: 3, heldForPayout: 0 },
    ]);
    expect(await onMap()).toBe(3);

    await saveSettings({
      ownStockEnabled: true,
      claimNeedsPayoutAccount: true,
    });
    expect((await shown()).items).toMatchObject([
      { available: 1, heldForPayout: 2 },
    ]);
    expect(await onMap()).toBe(1);
    // The one the business put up is claimed; the paid ones wait.
    expect((await claim(first)).status).toBe(201);
    const refused = await claim(second);
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ error: "payout_pending" });
    expect((await shown()).items).toMatchObject([
      { available: 0, heldForPayout: 2 },
    ]);

    // With its payout account ready, they can be claimed.
    await db
      .update(schema.signups)
      .set({ stripePayoutsReady: true })
      .where(eq(schema.signups.id, id));
    expect((await shown()).items).toMatchObject([
      { available: 2, heldForPayout: 0 },
    ]);
    expect((await claim(second)).status).toBe(201);
    await saveSettings({ ownStockEnabled: true });
  });

  it("links a sign-up to the account that sent it, and approval makes it the manager", async () => {
    const cookie = await adminCookie();
    const owner = await person("owner@example.org");
    const other = await person("other@example.org");

    expect((await signUp(owner.token)).status).toBe(200);
    // Signing up again as someone else, with the same email, changes nothing.
    expect((await signUp(other.token)).status).toBe(200);

    // The sender can get the wall ready while it waits; nobody else can, and
    // none of it is public yet.
    const waiting = await mine(owner.token);
    expect(waiting.walls).toMatchObject([{ live: false }]);
    expect(waiting.pending).toEqual([]);
    expect((await mine(other.token)).walls).toEqual([]);
    const id = waiting.walls[0]?.id as string;
    const add = (token: string) =>
      call(`/business/walls/${id}/items`, {
        token,
        body: { name: "Bag of groceries", priceCents: 1500 },
      });
    expect((await add(other.token)).status).toBe(404);
    expect((await add(owner.token)).status).toBe(201);
    expect((await call(`/merchants/${id}/wall`)).status).toBe(404);

    const list = await json<{
      signups: { id: string; applicantEmail: string | null }[];
    }>(call("/admin/api/signups", { cookie }));
    expect(list.signups[0]?.applicantEmail).toBe("owner@example.org");

    const approve = () =>
      call(`/admin/api/signups/${id}/approve`, { method: "POST", cookie });
    expect((await approve()).status).toBe(200);
    // Approving twice adds the manager, and writes it down, only once.
    expect((await approve()).status).toBe(200);

    const after = await mine(owner.token);
    expect(after.pending).toEqual([]);
    expect(after.walls).toMatchObject([{ id, live: true }]);
    expect((await mine(other.token)).walls).toEqual([]);
    const audit = await json<{
      entries: { action: string; target: string | null }[];
    }>(call("/admin/api/audit", { cookie }));
    // The sender was made the manager by signing up, not by an admin, so the
    // record of what admins did has no line for it.
    expect(
      audit.entries.filter(
        (entry) => entry.action === "wall_manager_added" && entry.target === id,
      ),
    ).toHaveLength(0);
  });

  it("links nothing when the sign-up is sent signed out", async () => {
    const cookie = await adminCookie();
    expect((await signUp()).status).toBe(200);
    const [row] = await db.select().from(schema.signups);
    expect(row?.createdByUserId).toBeNull();
    await call(`/admin/api/signups/${row?.id}/approve`, {
      method: "POST",
      cookie,
    });
    expect(await db.select().from(schema.wallManagers)).toEqual([]);
  });

  type Invited = {
    invites: { id: string; email: string }[];
    invited?: { email: string; emailed: boolean; code: string | null };
  };
  const useCode = (email: string, code: string, password = "my own password") =>
    call("/auth/invite", { body: { email, code, password } });
  const codeIn = (text: string) =>
    /code: ([A-Z2-9]{4}-[A-Z2-9]{4})/.exec(text)?.[1] ?? "";

  it("emails a sign-in code on approval when the sign-up was sent signed out", async () => {
    const cookie = await adminCookie();
    await signUp();
    sent.length = 0;
    const [row] = await db.select().from(schema.signups);
    const approved = await json<{
      invited?: { email: string; emailed: boolean };
    }>(
      call(`/admin/api/signups/${row?.id}/approve`, { method: "POST", cookie }),
    );
    expect(approved.invited).toEqual({
      email: "shop@example.org",
      emailed: true,
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.to).toBe("shop@example.org");
    expect(sent[0]?.subject).toBe("Corner Grocer is approved on Coverdit");
    const code = codeIn(sent[0]?.text ?? "");
    expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    // Only a hash of the code is kept.
    const [invite] = await db.select().from(schema.wallInvites);
    expect(invite?.codeHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(invite)).not.toContain(code.replace("-", ""));
    // Approving again sends nothing more, and leaves the code working.
    await call(`/admin/api/signups/${row?.id}/approve`, {
      method: "POST",
      cookie,
    });
    expect(sent).toHaveLength(1);

    // A wrong code is refused; the right one, typed loosely, makes the account.
    expect((await useCode("shop@example.org", "AAAA-AAAA")).status).toBe(401);
    expect((await useCode("other@example.org", code)).status).toBe(401);
    const used = await useCode(
      "Shop@Example.org",
      code.toLowerCase().replace("-", " "),
    );
    expect(used.status).toBe(200);
    const { token, account } = (await used.json()) as {
      token: string;
      account: { email: string };
    };
    expect(account.email).toBe("shop@example.org");
    expect((await mine(token)).walls).toMatchObject([
      { id: row?.id, live: true },
    ]);
    // The code works once, and the password they chose is their sign-in.
    expect((await useCode("shop@example.org", code)).status).toBe(401);
    expect(
      (
        await call("/auth/sign-in", {
          body: {
            provider: "password",
            email: "shop@example.org",
            password: "my own password",
          },
        })
      ).status,
    ).toBe(200);
  });

  it("lets an admin invite an address with no account, by email or by a code to pass on", async () => {
    const cookie = await adminCookie();
    const wallId = await business("Corner Cafe");
    const path = `/admin/api/signups/${wallId}/managers`;

    const emailed = await json<Invited>(
      call(path, { cookie, body: { email: "Cashier@Example.org" } }),
    );
    expect(emailed.invited).toEqual({
      email: "cashier@example.org",
      emailed: true,
      code: null,
    });
    expect(sent[0]?.subject).toBe("Set up your sign-in for Corner Cafe");
    expect(emailed.invites).toMatchObject([{ email: "cashier@example.org" }]);

    // Asking again for a code to pass on replaces the emailed one.
    const shown = await json<Invited>(
      call(path, {
        cookie,
        body: { email: "cashier@example.org", showCode: true },
      }),
    );
    expect(sent).toHaveLength(1);
    const code = shown.invited?.code ?? "";
    expect(code).toMatch(/^[A-Z2-9]{8}$/);
    expect(shown.invites).toHaveLength(1);
    expect(
      (await useCode("cashier@example.org", codeIn(sent[0]?.text ?? "")))
        .status,
    ).toBe(401);
    const used = await useCode("cashier@example.org", code);
    expect(used.status).toBe(200);
    const { token } = (await used.json()) as { token: string };
    expect((await mine(token)).walls).toMatchObject([{ id: wallId }]);
    expect((await json<Invited>(call(path, { cookie }))).invites).toEqual([]);

    // The audit log names the address, never the code.
    const { entries } = await json<{
      entries: { action: string; detail: string }[];
    }>(call("/admin/api/audit", { cookie }));
    const mineOnly = entries.filter(
      (entry) => entry.action === "wall_invite_sent",
    );
    expect(mineOnly.length).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(entries)).not.toContain(code);
  });

  it("gives up after five wrong codes, and an admin can cancel an invitation", async () => {
    const cookie = await adminCookie();
    const wallId = await business("Corner Cafe");
    const path = `/admin/api/signups/${wallId}/managers`;
    const first = await json<Invited>(
      call(path, { cookie, body: { email: "a@example.org", showCode: true } }),
    );
    for (let i = 0; i < 5; i++) {
      expect((await useCode("a@example.org", "ZZZZZZZZ")).status).toBe(401);
    }
    expect(
      (await useCode("a@example.org", first.invited?.code ?? "")).status,
    ).toBe(401);

    const second = await json<Invited>(
      call(path, { cookie, body: { email: "b@example.org", showCode: true } }),
    );
    const invite = second.invites.find((row) => row.email === "b@example.org");
    const cancelled = await call(
      `/admin/api/signups/${wallId}/invites/${invite?.id}`,
      { method: "DELETE", cookie },
    );
    expect(cancelled.status).toBe(200);
    expect(
      (await useCode("b@example.org", second.invited?.code ?? "")).status,
    ).toBe(401);
    expect(await db.select().from(schema.wallManagers)).toEqual([]);
  });

  it("takes an account made by typing the address away from whoever made it", async () => {
    const cookie = await adminCookie();
    // Someone else made an account with the shop's address before it signed up.
    const squatter = await person("shop@example.org");
    await signUp();
    const [row] = await db.select().from(schema.signups);
    sent.length = 0;
    await call(`/admin/api/signups/${row?.id}/approve`, {
      method: "POST",
      cookie,
    });
    // Nothing is linked on the strength of the typed address alone.
    expect((await mine(squatter.token)).walls).toEqual([]);
    const used = await useCode("shop@example.org", codeIn(sent[0]?.text ?? ""));
    expect(used.status).toBe(200);
    const { token } = (await used.json()) as { token: string };
    expect((await mine(token)).walls).toHaveLength(1);
    // The earlier session and password no longer work.
    expect((await call("/business", { token: squatter.token })).status).toBe(
      401,
    );
    expect(
      (
        await call("/auth/sign-in", {
          body: {
            provider: "password",
            email: "shop@example.org",
            password: "correct horse",
          },
        })
      ).status,
    ).toBe(401);
  });

  it("links the wall but sets no password for an address that signs in with Apple or Google", async () => {
    const cookie = await adminCookie();
    const [user] = await db
      .insert(schema.users)
      .values({ email: "shop@example.org" })
      .returning();
    await db.insert(schema.userIdentities).values({
      provider: "apple",
      subject: "apple-1",
      userId: user?.id as string,
    });
    await signUp();
    const [row] = await db.select().from(schema.signups);
    sent.length = 0;
    await call(`/admin/api/signups/${row?.id}/approve`, {
      method: "POST",
      cookie,
    });
    const used = await useCode("shop@example.org", codeIn(sent[0]?.text ?? ""));
    expect(used.status).toBe(409);
    expect(await used.json()).toEqual({ error: "sign_in_as_usual" });
    expect(await db.select().from(schema.userPasswords)).toEqual([]);
    expect(await db.select().from(schema.wallManagers)).toMatchObject([
      { signupId: row?.id, userId: user?.id },
    ]);
  });

  it("sends no code when an admin has switched that off", async () => {
    const cookie = await adminCookie();
    await db.delete(schema.settings);
    await db.insert(schema.settings).values({
      key: "app",
      value: {
        ...DEFAULT_APP_SETTINGS,
        business: { ...DEFAULT_APP_SETTINGS.business, inviteOnApproval: false },
      },
    });
    await signUp();
    sent.length = 0;
    const [row] = await db.select().from(schema.signups);
    await call(`/admin/api/signups/${row?.id}/approve`, {
      method: "POST",
      cookie,
    });
    expect(sent).toEqual([]);
  });

  it("gives the business a code with its first email, and tells it when it is approved", async () => {
    const cookie = await adminCookie();
    sent.length = 0;
    await signUp();
    expect(sent).toHaveLength(1);
    const used = await useCode("shop@example.org", codeIn(sent[0]?.text ?? ""));
    expect(used.status).toBe(200);
    const { token } = (await used.json()) as { token: string };
    const [row] = await db.select().from(schema.signups);
    // Before approval the wall is theirs to fill, and private.
    expect(
      (
        await call(`/business/walls/${row?.id}/items`, {
          token,
          body: { name: "Bag of groceries", priceCents: 1500 },
        })
      ).status,
    ).toBe(201);
    expect((await mine(token)).walls).toMatchObject([{ live: false }]);
    expect((await call(`/merchants/${row?.id}/wall`)).status).toBe(404);

    // Approval writes to them once, with no new code: they already have a sign-in.
    sent.length = 0;
    const approve = () =>
      call(`/admin/api/signups/${row?.id}/approve`, { method: "POST", cookie });
    await approve();
    await approve();
    expect(sent).toHaveLength(1);
    expect(sent[0]?.subject).toBe("Corner Grocer is approved on Coverdit");
    expect(codeIn(sent[0]?.text ?? "")).toBe("");
    expect((await mine(token)).walls).toMatchObject([{ live: true }]);
  });

  it("sends no code with the first email when an admin has switched that off", async () => {
    await db.delete(schema.settings);
    await db.insert(schema.settings).values({
      key: "app",
      value: {
        ...DEFAULT_APP_SETTINGS,
        business: {
          ...DEFAULT_APP_SETTINGS.business,
          setupBeforeApproval: false,
        },
      },
    });
    const owner = await person("owner@example.org");
    sent.length = 0;
    await signUp(owner.token);
    expect(sent).toHaveLength(1);
    expect(codeIn(sent[0]?.text ?? "")).toBe("");
    expect(await db.select().from(schema.wallInvites)).toEqual([]);
    expect(await db.select().from(schema.wallManagers)).toEqual([]);
    expect((await mine(owner.token)).pending).toHaveLength(1);
  });

  it("lists the first steps for the kind of business, and ticks them off", async () => {
    const { wallId, owner, addItem, stock } = await managedWall();
    const steps = async () =>
      (await mine(owner.token)).walls[0]?.checklist.map(
        (step) => `${step.id}:${step.done}`,
      );
    expect(await steps()).toEqual([
      "approved:true",
      "first_item:false",
      "item_photo:false",
      "first_handover:false",
    ]);

    const itemId = await addItem({ name: "Coffee", priceCents: 0 });
    expect(await steps()).toContain("first_item:true");

    // A group that gives for free is also asked to fill its own wall.
    await db
      .update(schema.signups)
      .set({ organizationType: "gives_for_free" })
      .where(eq(schema.signups.id, wallId));
    expect(await steps()).toContain("own_stock:false");
    expect((await stock(itemId, 1)).status).toBe(200);
    expect(await steps()).toContain("own_stock:true");
    // Still done after the item is taken back down.
    await stock(itemId, 0);
    expect((await mine(owner.token)).walls[0]?.kind).toBe("gives_for_free");

    // No photo step while photos are off; no list at all when an admin hides it.
    await saveSettings({ mediaEnabled: false });
    expect(await steps()).not.toContain("item_photo:false");
    await db
      .update(schema.settings)
      .set({
        value: {
          ...DEFAULT_APP_SETTINGS,
          business: { checklistEnabled: false },
        },
      })
      .where(eq(schema.settings.key, "app"));
    expect(await steps()).toEqual([]);
  });
});

describe("a business's logo", () => {
  const JPEG = new Uint8Array(64).fill(1);
  JPEG.set([0xff, 0xd8, 0xff, 0xe0]);
  const send = (
    wallId: string,
    token: string,
    bytes = JPEG,
    type = "image/jpeg",
  ) =>
    app.request(
      `/business/walls/${wallId}/logo`,
      {
        method: "PUT",
        headers: { "content-type": type, authorization: `Bearer ${token}` },
        body: new Blob([bytes as BlobPart]),
      },
      env,
    );
  type Mine = {
    walls: { id: string; logoUrl: string | null }[];
    pending: { id: string; logoUrl: string | null }[];
  };

  it("is added, changed and removed by its manager, and is public once approved", async () => {
    const { wallId, owner } = await managedWall();
    const stranger = await person("stranger@example.org");
    const publicLogo = () => call(`/partners/${wallId}/logo`);

    expect((await publicLogo()).status).toBe(404);
    expect((await send(wallId, stranger.token)).status).toBe(404);
    // What the phone calls the file counts for nothing: the bytes must match.
    expect(
      (await send(wallId, owner.token, new Uint8Array(64), "image/png")).status,
    ).toBe(415);
    expect(
      (await send(wallId, owner.token, JPEG, "image/svg+xml")).status,
    ).toBe(415);

    expect((await send(wallId, owner.token)).status).toBe(200);
    expect(files.size).toBe(1);
    const shown = await publicLogo();
    expect(shown.status).toBe(200);
    expect(shown.headers.get("content-type")).toBe("image/jpeg");
    expect(new Uint8Array(await shown.arrayBuffer())).toEqual(JPEG);

    const mine = await json<Mine>(call("/business", { token: owner.token }));
    const own = mine.walls[0]?.logoUrl as string;
    expect((await call(own, { token: owner.token })).status).toBe(200);
    expect((await call(own, { token: stranger.token })).status).toBe(404);
    expect((await call(own)).status).toBe(401);

    // A new one replaces the old file, and removing it leaves none behind.
    expect((await send(wallId, owner.token)).status).toBe(200);
    expect(files.size).toBe(1);
    expect(
      (
        await call(`/business/walls/${wallId}/logo`, {
          method: "DELETE",
          token: owner.token,
        })
      ).status,
    ).toBe(204);
    expect(files.size).toBe(0);
    expect((await publicLogo()).status).toBe(404);
  });

  it("can be added while waiting for approval, and stays private until then", async () => {
    const owner = await person("owner@example.org");
    await call("/signups", {
      token: owner.token,
      body: {
        kind: "organization",
        email: "shop@example.org",
        organizationName: "Corner Grocer",
        organizationType: "one_location",
        contactName: "Sam",
        address: "230 Auburn Ave NE",
        city: "Atlanta",
        state: "GA",
        postalCode: "30303",
        category: "grocery",
      },
    });
    const before = await json<Mine>(call("/business", { token: owner.token }));
    const id = before.walls[0]?.id as string;
    expect(before.walls[0]?.logoUrl).toBeNull();

    expect((await send(id, owner.token)).status).toBe(200);
    const after = await json<Mine>(call("/business", { token: owner.token }));
    expect(after.walls[0]?.logoUrl).toContain(`/business/walls/${id}/logo`);
    expect((await call(`/partners/${id}/logo`)).status).toBe(404);
  });

  it("keeps to the admin's size limit and switch, and an admin can take one down", async () => {
    const { wallId, owner } = await managedWall();
    const settings = (business: object) =>
      db
        .insert(schema.settings)
        .values({
          key: "app",
          value: { ...DEFAULT_APP_SETTINGS, business },
        })
        .onConflictDoUpdate({
          target: schema.settings.key,
          set: { value: { ...DEFAULT_APP_SETTINGS, business } },
        });
    const big = new Uint8Array(1024 * 1024 + 1).fill(1);
    big.set([0xff, 0xd8, 0xff, 0xe0]);
    await settings({ maxLogoMb: 1 });
    expect((await send(wallId, owner.token, big)).status).toBe(413);
    await settings({ logoUploadEnabled: false });
    expect((await send(wallId, owner.token)).status).toBe(503);
    await settings({});
    expect((await send(wallId, owner.token)).status).toBe(200);

    const setup = await call("/admin/api/setup", {
      body: {
        email: ADMIN,
        password: "a long enough password",
        setupCode: env.ADMIN_SETUP_CODE,
      },
    });
    const entry = setup.ok
      ? setup
      : await call("/admin/api/login", {
          body: { email: ADMIN, password: "a long enough password" },
        });
    const cookie = (entry.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    const path = `/admin/api/signups/${wallId}/logo`;
    expect((await call(path, { cookie })).status).toBe(200);
    expect((await call(path, { method: "DELETE" })).status).toBe(401);
    expect((await call(path, { method: "DELETE", cookie })).status).toBe(200);
    expect(files.size).toBe(0);
    expect((await call(`/partners/${wallId}/logo`)).status).toBe(404);
    const audit = await json<{
      entries: { action: string; target: string | null }[];
    }>(call("/admin/api/audit", { cookie }));
    expect(
      audit.entries.some(
        (e) => e.action === "signup_logo_removed" && e.target === wallId,
      ),
    ).toBe(true);
  });
});

describe("a person's picture", () => {
  const JPEG = new Uint8Array([
    0xff,
    0xd8,
    0xff,
    0xe0,
    ...new Array(60).fill(7),
  ]);
  const MP4 = new Uint8Array([
    0,
    0,
    0,
    24,
    0x66,
    0x74,
    0x79,
    0x70,
    ...new Array(92).fill(9),
  ]);
  const send = (token: string | undefined, bytes: Uint8Array, type: string) =>
    app.request(
      "/auth/me/avatar",
      {
        method: "PUT",
        headers: {
          "content-type": type,
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        body: new Blob([bytes as BlobPart]),
      },
      env,
    );
  type Me = { avatar: { kind: string; url: string } | null };

  it("takes a photo or a short video, checks what it really is, and serves it", async () => {
    const rosa = await person("rosa@example.org");
    expect((await send(undefined, JPEG, "image/jpeg")).status).toBe(401);
    // A video called a photo, and a file that is neither.
    expect((await send(rosa.token, MP4, "image/jpeg")).status).toBe(415);
    expect((await send(rosa.token, JPEG, "image/gif")).status).toBe(415);

    const photo = (await (
      await send(rosa.token, JPEG, "image/jpeg")
    ).json()) as Me;
    expect(photo.avatar).toMatchObject({ kind: "photo" });
    const first = photo.avatar?.url ?? "";
    const got = await call(first);
    expect(got.status).toBe(200);
    expect(got.headers.get("content-type")).toBe("image/jpeg");
    expect(new Uint8Array(await got.arrayBuffer())).toEqual(JPEG);

    // A video replaces it; the old file and its address are gone.
    const video = (await (
      await send(rosa.token, MP4, "video/mp4")
    ).json()) as Me;
    expect(video.avatar).toMatchObject({ kind: "video" });
    expect((await call(first)).status).toBe(404);
    expect(files.size).toBe(1);
    expect(
      (await json<Me>(call("/auth/me", { token: rosa.token }))).avatar,
    ).toEqual(video.avatar);

    // Too big for an admin's limit.
    await saveSettings({ avatarMaxVideoMb: 1 });
    const big = new Uint8Array(1024 * 1024 + 1);
    big.set(MP4);
    expect((await send(rosa.token, big, "video/mp4")).status).toBe(413);
    // A hidden account's picture is not served.
    await db
      .update(schema.users)
      .set({ hiddenAt: new Date() })
      .where(eq(schema.users.id, rosa.id));
    expect((await call(video.avatar?.url ?? "")).status).toBe(404);
    await db
      .update(schema.users)
      .set({ hiddenAt: null })
      .where(eq(schema.users.id, rosa.id));

    // The person can take it down, and an admin can switch pictures off.
    const gone = await call("/auth/me/avatar", {
      method: "DELETE",
      token: rosa.token,
    });
    expect(((await gone.json()) as Me).avatar).toBeNull();
    expect(files.size).toBe(0);
    await saveSettings({ avatarsEnabled: false });
    expect((await send(rosa.token, JPEG, "image/jpeg")).status).toBe(503);
  });

  it("shows a picture in the feed only with a name the giver chose to show", async () => {
    const rosa = await person("rosa@example.org");
    await db
      .update(schema.users)
      .set({ name: "Rosa Diaz" })
      .where(eq(schema.users.id, rosa.id));
    await send(rosa.token, JPEG, "image/jpeg");
    await db.insert(schema.gifts).values({
      requestId: crypto.randomUUID(),
      userId: rosa.id,
      giftCents: 500,
      tipCents: 0,
      feeCents: 0,
      status: "paid",
      paidAt: new Date(),
    });
    type Feed = { entries: { name: string | null; avatar: object | null }[] };
    const feed = () => json<Feed>(call("/feed/latest"));
    expect((await feed()).entries[0]).toMatchObject({
      name: null,
      avatar: null,
    });
    await call("/auth/me", {
      method: "PUT",
      token: rosa.token,
      body: { showInFeed: true },
    });
    expect((await feed()).entries[0]).toMatchObject({
      name: "Rosa D.",
      avatar: { kind: "photo" },
    });
    // A public name of their own takes the place of the short name. It has
    // to fit the rule and be theirs alone, whatever the capitals.
    const ana = await person("ana@example.org");
    const name = (token: string | undefined, handle: string | null) =>
      call("/auth/me", { method: "PUT", token, body: { handle } });
    expect((await name(undefined, "RosaGives")).status).toBe(401);
    for (const bad of [
      "ro",
      "1rosa",
      "rosa gives",
      "x".repeat(21),
      "Coverdit",
    ]) {
      expect((await name(rosa.token, bad)).status).not.toBe(200);
    }
    const named = await name(rosa.token, "RosaGives");
    expect(named.status).toBe(200);
    expect(await named.json()).toMatchObject({
      handle: "RosaGives",
      showInFeed: true,
    });
    expect((await name(ana.token, "rosagives")).status).toBe(409);
    expect((await name(rosa.token, "rosaGIVES")).status).toBe(200);
    expect((await feed()).entries[0]).toMatchObject({ name: "rosaGIVES" });
    // An admin can switch public names off, and the short name is back.
    await saveSettings({ handlesEnabled: false });
    expect((await feed()).entries[0]).toMatchObject({ name: "Rosa D." });
    expect((await name(ana.token, "AnaGives")).status).toBe(403);
    await saveSettings({ handlesEnabled: true });
    // Giving it up frees it for someone else.
    expect((await name(rosa.token, null)).status).toBe(200);
    expect((await name(ana.token, "RosaGives")).status).toBe(200);
    expect((await feed()).entries[0]).toMatchObject({ name: "Rosa D." });

    // Deleting the account takes the file with it.
    await call("/auth/me", { method: "DELETE", token: rosa.token });
    expect(files.size).toBe(0);
  });
});

describe("the feed", () => {
  it("shows who covered what, naming only a giver who chose that", async () => {
    const { wallId, addItem } = await managedWall();
    const soup = await addItem({ name: "Soup", priceCents: 600 });
    await db
      .update(schema.signups)
      .set({ city: "Atlanta", state: "GA" })
      .where(eq(schema.signups.id, wallId));
    const rosa = await person("rosa@example.org");
    await db
      .update(schema.users)
      .set({ name: "Rosa Diaz" })
      .where(eq(schema.users.id, rosa.id));
    const gift = (values: object) =>
      db.insert(schema.gifts).values({
        requestId: crypto.randomUUID(),
        userId: rosa.id,
        giftCents: 1234,
        tipCents: 0,
        feeCents: 0,
        status: "paid",
        paidAt: new Date(),
        ...values,
      });
    await gift({ itemId: soup, itemName: "Soup", quantity: 2 });
    await gift({
      city: "Macon",
      state: "GA",
      paidAt: new Date(Date.now() - 1000),
    });
    await gift({ paidAt: new Date(Date.now() - 2000) });
    // Started and never paid, and one at a business not public: neither shows.
    await gift({ itemId: soup, itemName: "Soup", status: "pending" });
    const hidden = await managedWall("Hidden Place");
    const bread = await hidden.addItem({ name: "Bread", priceCents: 300 });
    await db
      .update(schema.signups)
      .set({ hiddenAt: new Date() })
      .where(eq(schema.signups.id, hidden.wallId));
    await gift({ itemId: bread, itemName: "Bread" });

    type Feed = {
      areas: string[];
      entries: {
        name: string | null;
        initials: string | null;
        item: string | null;
        placeName: string | null;
        area: string | null;
      }[];
    };
    const feed = (query = "", token?: string) =>
      call(`/feed/latest${query}`, { token });
    const first = await json<Feed>(feed());
    expect(first.areas).toEqual(["Atlanta, GA", "Macon, GA"]);
    // Nobody is named until they choose to be.
    expect(first.entries).toEqual([
      expect.objectContaining({
        name: null,
        initials: null,
        item: "2 × Soup",
        placeName: "Corner Cafe",
        area: "Atlanta, GA",
      }),
      expect.objectContaining({
        item: null,
        placeName: null,
        area: "Macon, GA",
      }),
      expect.objectContaining({ item: null, area: null }),
    ]);

    // The giver's own choice, which only they can make.
    expect(
      (await call("/auth/me", { method: "PUT", body: { showInFeed: true } }))
        .status,
    ).toBe(401);
    const chosen = await call("/auth/me", {
      method: "PUT",
      token: rosa.token,
      body: { showInFeed: true },
    });
    expect(await chosen.json()).toMatchObject({
      showInFeed: true,
      intent: null,
    });
    // What they are here for: asked once, kept, and theirs to change.
    for (const intent of ["need", "give"]) {
      const kept = await call("/auth/me", {
        method: "PUT",
        token: rosa.token,
        body: { intent },
      });
      expect(await kept.json()).toMatchObject({ intent, showInFeed: true });
    }
    expect(
      (
        await call("/auth/me", {
          method: "PUT",
          token: rosa.token,
          body: { intent: "business" },
        })
      ).status,
    ).toBe(400);
    const named = await json<Feed>(feed("?area=atlanta,%20ga"));
    expect(named.entries).toEqual([
      expect.objectContaining({ name: "Rosa D.", initials: "RD" }),
    ]);
    // Never an amount or an email.
    const text = JSON.stringify(await json<Feed>(feed()));
    expect(text).not.toContain("rosa@example.org");
    expect(text).not.toContain("1234");
    expect(text).not.toContain("Diaz");

    // An admin can keep it for people who are signed in, or switch it off.
    await saveSettings({ feedAudience: "signed_in" });
    expect((await feed()).status).toBe(401);
    expect((await feed("", rosa.token)).status).toBe(200);
    await saveSettings({ feedEnabled: false });
    expect((await feed("", rosa.token)).status).toBe(404);
  });
});

describe("notifications", () => {
  // Stands in for Expo's service, and keeps what it was asked to send.
  type Pushed = {
    to: string;
    title: string;
    body: string;
    data: { url: string };
  };
  const pushed: Pushed[] = [];
  let answer: (messages: Pushed[]) => unknown = (messages) => ({
    data: messages.map(() => ({ status: "ok" })),
  });
  beforeEach(() => {
    pushed.length = 0;
    answer = (messages) => ({ data: messages.map(() => ({ status: "ok" })) });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: { body: string }) => {
        expect(url).toBe("https://exp.host/--/api/v2/push/send");
        const messages = JSON.parse(init.body) as Pushed[];
        pushed.push(...messages);
        return Response.json(answer(messages));
      }),
    );
    return () => vi.unstubAllGlobals();
  });
  const phone = (name: string) => `ExponentPushToken[${name}-0123456789]`;
  const turnOn = (token: string, name: string) =>
    call("/push/token", {
      method: "PUT",
      token,
      body: { token: phone(name), platform: "ios" },
    });
  const phones = async () =>
    (await db.select().from(schema.pushTokens)).map((row) => row.token);

  it("keeps a phone's address for the person signed in on it, and lets it go", async () => {
    const ana = await person("ana@example.org");
    const ben = await person("ben@example.org");
    expect(
      (
        await call("/push/token", {
          method: "PUT",
          body: { token: phone("ana"), platform: "ios" },
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await call("/push/token", {
          method: "PUT",
          token: ana.token,
          body: { token: "not-an-address", platform: "ios" },
        })
      ).status,
    ).toBe(400);
    expect((await turnOn(ana.token, "shared")).status).toBe(200);
    expect((await turnOn(ana.token, "shared")).status).toBe(200);
    expect(await phones()).toEqual([phone("shared")]);
    // Ben signs in on the same phone: it is his now, not also Ana's.
    await turnOn(ben.token, "shared");
    const rows = await db.select().from(schema.pushTokens);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.userId).toBe(ben.id);
    // Ana cannot switch Ben's phone off; Ben can.
    const off = (token: string) =>
      call("/push/token", {
        method: "DELETE",
        token,
        body: { token: phone("shared") },
      });
    await off(ana.token);
    expect(await phones()).toHaveLength(1);
    await off(ben.token);
    expect(await phones()).toEqual([]);
    // Only the newest few phones are kept for one person.
    for (const name of ["a", "b", "c", "d", "e", "f", "g"]) {
      await turnOn(ana.token, name);
    }
    expect(await phones()).toHaveLength(5);
  });

  it("tells the business about a claim and a gift, and the giver about the hand-over", async () => {
    await saveSettings();
    const { wallId, owner, addItem } = await managedWall();
    const coffee = await addItem({ name: "Coffee", priceCents: 300 });
    const giver = await person("giver@example.org");
    const ana = await person("ana@example.org");
    await turnOn(owner.token, "owner");
    await turnOn(giver.token, "giver");
    await turnOn(ana.token, "ana");
    // The business is told who covered it by a short name, never an email.
    await db
      .update(schema.users)
      .set({ name: "Rosa Diaz" })
      .where(eq(schema.users.id, giver.id));

    const { giftId } = await json<{ giftId: string }>(
      call("/gifts", {
        token: giver.token,
        body: {
          requestId: crypto.randomUUID(),
          tipPercent: 0,
          itemId: coffee,
          giftCents: 600,
          quantity: 2,
        },
      }),
    );
    expect(pushed).toEqual([]);
    await hook({
      id: "evt_push",
      type: "payment_intent.succeeded",
      data: { object: { id: "pi_1", metadata: { giftId } } },
    });
    expect(pushed).toMatchObject([
      {
        to: phone("owner"),
        title: "Rosa D. CoverdIt",
        body: "2 × Coffee is now waiting on your wall.",
        data: { url: "/manage" },
      },
    ]);

    pushed.length = 0;
    const ticket = await json<Ticket>(
      call(`/wall/items/${coffee}/claim`, { method: "POST", token: ana.token }),
    );
    expect(pushed).toMatchObject([
      {
        to: phone("owner"),
        title: "Someone claimed an item",
        body: "Coffee. They have 60 minutes to pick it up.",
      },
    ]);

    pushed.length = 0;
    await call(`/business/walls/${wallId}/redeem`, {
      token: owner.token,
      body: { code: ticket.code },
    });
    expect(pushed).toMatchObject([
      {
        to: phone("giver"),
        title: "Your gift was picked up",
        body: "Someone just picked up the Coffee you covered at Corner Cafe.",
        data: { url: "/account" },
      },
    ]);
    // Nothing sent anywhere says who claimed.
    expect(JSON.stringify(pushed)).not.toContain("ana");
  });

  it("emails the people who run the business what was covered and claimed, and never who claimed", async () => {
    await saveSettings();
    const { wallId, owner, addItem } = await managedWall();
    const coffee = await addItem({ name: "Coffee <b>", priceCents: 300 });
    const giver = await person("giver@example.org");
    const ana = await person("ana@example.org");
    // Someone at the counter is not written to; only who runs the business.
    const counter = await person("counter@example.org");
    await db
      .insert(schema.wallManagers)
      .values({ signupId: wallId, userId: counter.id, role: "employee" });
    await db
      .update(schema.users)
      .set({ name: "Rosa Diaz" })
      .where(eq(schema.users.id, giver.id));
    const [boss] = await db
      .select({ email: schema.users.email })
      .from(schema.users)
      .where(eq(schema.users.id, owner.id));
    const toBusiness = () =>
      sent.filter((mail) => mail.to !== "giver@example.org");
    const pay = async (event: string) => {
      const { giftId } = await json<{ giftId: string }>(
        call("/gifts", {
          token: giver.token,
          body: {
            requestId: crypto.randomUUID(),
            tipPercent: 0,
            itemId: coffee,
            giftCents: 600,
            quantity: 2,
          },
        }),
      );
      await hook({
        id: event,
        type: "payment_intent.succeeded",
        data: { object: { id: `pi_${event}`, metadata: { giftId } } },
      });
    };

    sent.length = 0;
    await pay("evt_mail_1");
    expect(toBusiness()).toHaveLength(1);
    const covered = toBusiness()[0];
    expect(covered?.to).toBe(boss?.email);
    expect(covered?.subject).toBe("2 × Coffee <b> was covered at Corner Cafe");
    expect(covered?.text).toContain("Rosa D. covered 2 × Coffee <b>");
    // What a stranger typed is escaped, and the giver's email is never given.
    expect(covered?.html).toContain("Coffee &lt;b&gt;");
    expect(covered?.html).not.toContain("<b>");
    expect(JSON.stringify(covered)).not.toContain("giver@example.org");

    sent.length = 0;
    const ticket = await json<Ticket>(
      call(`/wall/items/${coffee}/claim`, { method: "POST", token: ana.token }),
    );
    expect(toBusiness()).toHaveLength(1);
    expect(toBusiness()[0]?.to).toBe(boss?.email);
    expect(toBusiness()[0]?.subject).toBe("Someone claimed Coffee <b>");

    sent.length = 0;
    const at = new Date(Date.now() + 20 * 60_000).toISOString();
    expect(
      (
        await call(`/tickets/${ticket.id}/pickup-time`, {
          method: "PUT",
          token: ana.token,
          body: { pickupAt: at },
        })
      ).status,
    ).toBe(200);
    expect(toBusiness()).toHaveLength(1);
    expect(toBusiness()[0]?.text).toContain("said when they plan to collect");
    // Nothing sent says who claimed.
    expect(JSON.stringify(sent)).not.toContain("ana@");

    // A business nobody has a sign-in for is written to where it signed up.
    await db.delete(schema.wallManagers);
    const [place] = await db
      .select({ email: schema.signups.email })
      .from(schema.signups)
      .where(eq(schema.signups.id, wallId));
    sent.length = 0;
    await pay("evt_mail_2");
    expect(toBusiness().map((mail) => mail.to)).toEqual([place?.email]);

    // The admin's switches.
    const value = {
      ...DEFAULT_APP_SETTINGS,
      notifications: {
        ...DEFAULT_APP_SETTINGS.notifications,
        coveredEmailToBusiness: false,
        claimEmailToBusiness: false,
      },
    };
    await db
      .update(schema.settings)
      .set({ value })
      .where(eq(schema.settings.key, "app"));
    sent.length = 0;
    await pay("evt_mail_3");
    await call(`/wall/items/${coffee}/claim`, {
      method: "POST",
      token: giver.token,
    });
    expect(toBusiness()).toEqual([]);
  });

  it("obeys the admin's switches, and forgets a phone the app was removed from", async () => {
    const { owner, addItem, stock } = await managedWall();
    const soup = await addItem({ name: "Soup", priceCents: 0 });
    await stock(soup, 3);
    await turnOn(owner.token, "owner");
    const ana = await person("ana@example.org");
    const claim = () =>
      call(`/wall/items/${soup}/claim`, { method: "POST", token: ana.token });
    const settings = (notifications: object) =>
      db
        .insert(schema.settings)
        .values({
          key: "app",
          value: {
            ...DEFAULT_APP_SETTINGS,
            wall: {
              ...DEFAULT_APP_SETTINGS.wall,
              maxActiveTickets: 5,
              maxClaimsPerDay: 5,
            },
            notifications: {
              ...DEFAULT_APP_SETTINGS.notifications,
              ...notifications,
            },
          },
        })
        .onConflictDoUpdate({
          target: schema.settings.key,
          set: {
            value: {
              ...DEFAULT_APP_SETTINGS,
              wall: {
                ...DEFAULT_APP_SETTINGS.wall,
                maxActiveTickets: 5,
                maxClaimsPerDay: 5,
              },
              notifications: {
                ...DEFAULT_APP_SETTINGS.notifications,
                ...notifications,
              },
            },
          },
        });

    await settings({ claimToBusiness: false });
    expect((await claim()).status).toBe(201);
    expect(pushed).toEqual([]);
    await settings({ enabled: false });
    expect((await claim()).status).toBe(201);
    expect(pushed).toEqual([]);

    // Expo says the app is gone from that phone. The claim still works.
    await settings({});
    answer = (messages) => ({
      data: messages.map(() => ({
        status: "error",
        details: { error: "DeviceNotRegistered" },
      })),
    });
    expect((await claim()).status).toBe(201);
    expect(pushed).toHaveLength(1);
    expect(await phones()).toEqual([]);
  });

  it("never lets a failing notification service break a claim", async () => {
    const { owner, addItem, stock } = await managedWall();
    const soup = await addItem({ name: "Soup", priceCents: 0 });
    await stock(soup, 1);
    await turnOn(owner.token, "owner");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("down");
      }),
    );
    const ana = await person("ana@example.org");
    expect(
      (
        await call(`/wall/items/${soup}/claim`, {
          method: "POST",
          token: ana.token,
        })
      ).status,
    ).toBe(201);
    expect(await phones()).toEqual([phone("owner")]);
  });
});

describe("who someone is at a business", () => {
  type Me = { persona: string; businessRole: string | null };
  const me = (token: string) => json<Me>(call("/auth/me", { token }));
  type Staff = {
    outcome?: string;
    members: { userId: string; email: string; role: string; you: boolean }[];
    invites: { id: string; email: string; role: string }[];
  };
  const team = (wallId: string, token: string) =>
    call(`/business/walls/${wallId}/team`, { token });
  const add = (wallId: string, token: string, email: string, role?: string) =>
    call(`/business/walls/${wallId}/team`, { token, body: { email, role } });

  it("tells the app whether the person is a neighbor, an employee or an admin", async () => {
    const { wallId, owner } = await managedWall();
    const ana = await person("ana@example.org");
    const sam = await person("sam@example.org");
    expect(await me(ana.token)).toMatchObject({
      persona: "neighbor",
      businessRole: null,
    });
    expect(await me(owner.token)).toMatchObject({
      persona: "business",
      businessRole: "admin",
    });
    expect((await add(wallId, owner.token, "sam@example.org")).status).toBe(
      200,
    );
    expect(await me(sam.token)).toMatchObject({
      persona: "business",
      businessRole: "employee",
    });
    // Signing in says so too, so the app can open on the right side at once.
    const again = await json<{ account: Me }>(
      call("/auth/sign-in", {
        body: {
          provider: "password",
          email: "sam@example.org",
          password: "correct horse",
        },
      }),
    );
    expect(again.account).toMatchObject({ businessRole: "employee" });
  });

  it("lets an employee work the counter but not run the business", async () => {
    const { wallId, owner, addItem, stock } = await managedWall();
    const soup = await addItem({ name: "Soup", priceCents: 0 });
    await stock(soup, 1);
    const sam = await person("sam@example.org");
    await add(wallId, owner.token, "sam@example.org", "employee");
    const as = (path: string, method: string, body?: unknown) =>
      call(path, { method, token: sam.token, body });

    const mine = await json<{
      walls: { role: string; can: Record<string, boolean> }[];
    }>(call("/business", { token: sam.token }));
    expect(mine.walls[0]).toMatchObject({
      role: "employee",
      can: {
        items: false,
        stock: true,
        pickup: false,
        logo: false,
        team: false,
        payments: false,
      },
    });

    // The menu, the times, the team and the money are the admin's.
    const item = { name: "Tea", priceCents: 200 };
    for (const [path, method, body] of [
      [`/business/walls/${wallId}/items`, "POST", item],
      [`/business/items/${soup}`, "PUT", { ...item, active: false }],
      [`/business/items/${soup}`, "DELETE", undefined],
      [`/business/walls/${wallId}/pickup`, "DELETE", undefined],
      [`/business/walls/${wallId}/team`, "GET", undefined],
      [`/business/walls/${wallId}/team`, "POST", { email: "x@example.org" }],
      [`/business/walls/${wallId}/payments`, "GET", undefined],
      [`/business/walls/${wallId}/payout-account`, "POST", {}],
    ] as const) {
      expect((await as(path, method, body)).status, `${method} ${path}`).toBe(
        403,
      );
    }
    // Putting stock up and handing a ticket over are the counter's work.
    expect(
      (await as(`/business/items/${soup}/stock`, "PUT", { count: 2 })).status,
    ).toBe(200);
    const ana = await person("ana@example.org");
    const ticket = await json<Ticket>(
      call(`/wall/items/${soup}/claim`, { method: "POST", token: ana.token }),
    );
    expect(
      (
        await as(`/business/walls/${wallId}/redeem`, "POST", {
          code: ticket.code,
        })
      ).status,
    ).toBe(200);

    // An admin of Coverdit can keep stock for admins only.
    const value = {
      ...DEFAULT_APP_SETTINGS,
      business: {
        ...DEFAULT_APP_SETTINGS.business,
        employeesCanChangeStock: false,
      },
    };
    await db
      .insert(schema.settings)
      .values({ key: "app", value })
      .onConflictDoUpdate({ target: schema.settings.key, set: { value } });
    expect(
      (await as(`/business/items/${soup}/stock`, "PUT", { count: 1 })).status,
    ).toBe(403);
  });

  it("lets an admin build the team, and never leaves a business with no admin", async () => {
    const { wallId, owner } = await managedWall();
    const sam = await person("sam@example.org");
    sent.length = 0;

    // Someone with an account works here at once.
    const added = await json<Staff>(
      add(wallId, owner.token, "sam@example.org"),
    );
    expect(added.outcome).toBe("added");
    expect(added.members).toHaveLength(2);
    expect(added.members.find((m) => m.you)?.userId).toBe(owner.id);
    expect(added.members.find((m) => !m.you)).toMatchObject({
      email: "sam@example.org",
      role: "employee",
    });
    expect((await add(wallId, owner.token, "sam@example.con")).status).toBe(
      400,
    );

    // Someone without one is emailed a code, which the business never sees.
    const invited = await json<Staff>(
      add(wallId, owner.token, "new@example.org", "employee"),
    );
    expect(invited.outcome).toBe("invited");
    expect(invited.invites).toMatchObject([
      { email: "new@example.org", role: "employee" },
    ]);
    expect(sent).toHaveLength(1);
    const code = /code: ([A-Z2-9]{4})-([A-Z2-9]{4})/.exec(sent[0]?.text ?? "");
    expect(JSON.stringify(invited)).not.toContain(code?.[1] ?? "none");
    const joined = await json<{
      token: string;
      account: { businessRole: string };
    }>(
      call("/auth/invite", {
        body: {
          email: "new@example.org",
          code: `${code?.[1]}${code?.[2]}`,
          password: "correct horse",
        },
      }),
    );
    expect(joined.account.businessRole).toBe("employee");
    expect((await team(wallId, joined.token)).status).toBe(403);

    // Roles change, but the last admin stays one and cannot be removed.
    const role = (userId: string, to: string) =>
      call(`/business/walls/${wallId}/team/${userId}`, {
        method: "PUT",
        token: owner.token,
        body: { role: to },
      });
    const remove = (userId: string, token = owner.token) =>
      call(`/business/walls/${wallId}/team/${userId}`, {
        method: "DELETE",
        token,
      });
    expect((await role(owner.id, "employee")).status).toBe(409);
    expect((await remove(owner.id)).status).toBe(409);
    expect((await role(sam.id, "admin")).status).toBe(200);
    expect((await team(wallId, sam.token)).status).toBe(200);
    expect((await remove(owner.id, sam.token)).status).toBe(200);
    expect((await team(wallId, owner.token)).status).toBe(404);

    // An invitation not yet used can be taken back.
    const pending = await json<Staff>(
      add(wallId, sam.token, "later@example.org"),
    );
    const left = await json<Staff>(
      call(`/business/walls/${wallId}/invites/${pending.invites[0]?.id}`, {
        method: "DELETE",
        token: sam.token,
      }),
    );
    expect(left.invites).toHaveLength(0);
  });

  it("lets an admin of Coverdit see and change what someone is at a business", async () => {
    const setup = await call("/admin/api/setup", {
      body: {
        email: ADMIN,
        password: "a long enough password",
        setupCode: env.ADMIN_SETUP_CODE,
      },
    });
    const entry = setup.ok
      ? setup
      : await call("/admin/api/login", {
          body: { email: ADMIN, password: "a long enough password" },
        });
    const cookie = (entry.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    const { wallId, owner } = await managedWall();
    const sam = await person("sam@example.org");
    type People = {
      managers: { userId: string; email: string; role: string }[];
      invites: { email: string; role: string }[];
    };
    const path = `/admin/api/signups/${wallId}/managers`;
    const role = (userId: string, to: string, withCookie = cookie) =>
      call(`${path}/${userId}`, {
        method: "PUT",
        cookie: withCookie,
        body: { role: to },
      });

    // Added as an employee; an invitation carries its role too.
    const added = await json<People>(
      call(path, {
        cookie,
        body: { email: "sam@example.org", role: "employee" },
      }),
    );
    expect(added.managers.find((m) => m.userId === sam.id)?.role).toBe(
      "employee",
    );
    expect(added.managers.find((m) => m.userId === owner.id)?.role).toBe(
      "admin",
    );
    const invited = await json<People>(
      call(path, {
        cookie,
        body: { email: "new@example.org", role: "employee", showCode: true },
      }),
    );
    expect(invited.invites).toMatchObject([
      { email: "new@example.org", role: "employee" },
    ]);

    expect((await role(sam.id, "admin", "")).status).toBe(401);
    expect((await role(sam.id, "boss")).status).toBe(400);
    expect((await role(crypto.randomUUID(), "admin")).status).toBe(404);
    // The only admin stays one.
    expect((await role(owner.id, "employee")).status).toBe(409);
    const promoted = await json<People>(role(sam.id, "admin"));
    expect(promoted.managers.every((m) => m.role === "admin")).toBe(true);
    expect((await role(owner.id, "employee")).status).toBe(200);
    // The business's own screens follow at once.
    expect(
      (await call(`/business/walls/${wallId}/team`, { token: owner.token }))
        .status,
    ).toBe(403);
    const log = await db.select().from(schema.auditLog);
    expect(
      log.filter((row) => row.action === "wall_manager_role_changed"),
    ).toHaveLength(2);
  });

  it("pays a business for what it hands over, once its payout account is ready", async () => {
    const { wallId, owner, addItem } = await managedWall();
    const coffee = await addItem({ name: "Coffee", priceCents: 300 });
    const [rosa] = await db
      .insert(schema.users)
      .values({ email: "rosa@example.org", name: "rosa maria diaz" })
      .returning({ id: schema.users.id });
    // Paid for at 300 each; the menu price going up later changes nothing owed.
    const [gift] = await db
      .insert(schema.gifts)
      .values({
        requestId: crypto.randomUUID(),
        userId: rosa?.id,
        giftCents: 900,
        tipCents: 90,
        feeCents: 10,
        itemId: coffee,
        quantity: 3,
        status: "paid",
        paidAt: new Date(),
        stripeChargeId: "ch_1",
      })
      .returning({ id: schema.gifts.id });
    await db.insert(schema.wallUnits).values([
      { itemId: coffee, giftId: gift?.id, status: "available" },
      { itemId: coffee, giftId: gift?.id, status: "available" },
      {
        itemId: coffee,
        giftId: gift?.id,
        status: "redeemed",
        redeemedAt: new Date(),
      },
    ]);
    await call(`/business/items/${coffee}`, {
      method: "PUT",
      token: owner.token,
      body: { name: "Coffee", priceCents: 450 },
    });
    type Payments = {
      account: { status: string };
      handedOverCents: number;
      waitingCents: number;
      paidOutCents: number;
      recent: {
        itemName: string;
        amountCents: number;
        status: string;
        giver: {
          name: string | null;
          gifts: number;
          places: string[];
          placeCount: number;
        } | null;
      }[];
    };
    const payments = () =>
      json<Payments>(
        call(`/business/walls/${wallId}/payments`, { token: owner.token }),
      );
    const link = () =>
      call(`/business/walls/${wallId}/payout-account`, {
        token: owner.token,
        body: {},
      });
    const payouts = async (payoutsEnabled: boolean) => {
      const value = {
        ...DEFAULT_APP_SETTINGS,
        business: { ...DEFAULT_APP_SETTINGS.business, payoutsEnabled },
      };
      await db
        .insert(schema.settings)
        .values({ key: "app", value })
        .onConflictDoUpdate({ target: schema.settings.key, set: { value } });
    };

    // The business sees who covered each one: a short name, how many gifts
    // and where, and never the email. An admin can switch that off.
    const shown = await payments();
    expect(shown.recent[0]?.giver).toMatchObject({
      name: "Rosa D.",
      gifts: 1,
      places: ["Corner Cafe"],
      placeCount: 1,
    });
    expect(JSON.stringify(shown)).not.toContain("rosa@example.org");
    await db.delete(schema.settings);
    await db.insert(schema.settings).values({
      key: "app",
      value: {
        ...DEFAULT_APP_SETTINGS,
        business: {
          ...DEFAULT_APP_SETTINGS.business,
          giverDetailsShown: false,
        },
      },
    });
    expect((await payments()).recent.map((row) => row.giver)).toEqual([
      null,
      null,
      null,
    ]);

    // Switched off by an admin: nothing to set up, nothing sent.
    await payouts(false);
    expect(await payments()).toMatchObject({
      account: { status: "not_available" },
      handedOverCents: 300,
      waitingCents: 600,
      paidOutCents: 0,
    });
    expect((await link()).status).toBe(503);
    expect(createAccount).not.toHaveBeenCalled();

    // On, with no account yet. Setting one up makes the business a Stripe account
    // once, and sends Stripe nothing about the business.
    await payouts(true);
    expect((await payments()).account.status).toBe("not_set_up");
    createAccount.mockResolvedValue({ id: "acct_1" });
    createAccountLink.mockResolvedValue({ url: "https://connect.example/go" });
    retrieveAccount.mockResolvedValue({
      payouts_enabled: false,
      details_submitted: false,
    });
    const first = await link();
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ url: "https://connect.example/go" });
    expect((await link()).status).toBe(200);
    expect(createAccount).toHaveBeenCalledTimes(1);
    expect(createAccount.mock.calls[0]?.[0]).toEqual({
      type: "express",
      country: "US",
      capabilities: { transfers: { requested: true } },
      metadata: { signupId: wallId },
    });
    expect(createAccountLink.mock.calls[1]?.[0]).toMatchObject({
      account: "acct_1",
      type: "account_onboarding",
    });
    // An employee has no business here.
    const sam = await person("sam@example.org");
    await db
      .insert(schema.wallManagers)
      .values({ signupId: wallId, userId: sam.id, role: "employee" });
    expect(
      (
        await call(`/business/walls/${wallId}/payout-account`, {
          token: sam.token,
          body: {},
        })
      ).status,
    ).toBe(403);

    // While Stripe is still checking, nothing is sent.
    expect((await payments()).account.status).toBe("pending");
    expect(createTransfer).not.toHaveBeenCalled();

    // Ready: the one already handed over is paid, once, at what the giver paid.
    retrieveAccount.mockResolvedValue({
      payouts_enabled: true,
      details_submitted: true,
    });
    createTransfer.mockImplementation(async () => ({
      id: `tr_${createTransfer.mock.calls.length}`,
    }));
    const ready = await payments();
    expect(ready).toMatchObject({
      account: { status: "ready" },
      handedOverCents: 300,
      waitingCents: 600,
      paidOutCents: 300,
    });
    expect(ready.recent.map((row) => row.status).sort()).toEqual([
      "paid_out",
      "waiting",
      "waiting",
    ]);
    expect(createTransfer).toHaveBeenCalledTimes(1);
    expect(createTransfer.mock.calls[0]?.[0]).toMatchObject({
      amount: 300,
      currency: "usd",
      destination: "acct_1",
      source_transaction: "ch_1",
    });
    await payments();
    expect(createTransfer).toHaveBeenCalledTimes(1);

    // A hand-over pays for itself. If the money cannot be sent, the hand-over
    // still happens, and it is tried again later.
    await saveSettings();
    const neighbor = await person("neighbor@example.org");
    const handOver = async () => {
      const ticket = await json<Ticket>(
        call(`/wall/items/${coffee}/claim`, {
          method: "POST",
          token: neighbor.token,
        }),
      );
      return call(`/business/walls/${wallId}/redeem`, {
        token: owner.token,
        body: { code: ticket.code },
      });
    };
    expect((await handOver()).status).toBe(200);
    expect(createTransfer).toHaveBeenCalledTimes(2);
    createTransfer.mockRejectedValueOnce({ code: "balance_insufficient" });
    expect((await handOver()).status).toBe(200);
    expect(createTransfer).toHaveBeenCalledTimes(3);
    expect((await payments()).paidOutCents).toBe(900);
    expect(createTransfer).toHaveBeenCalledTimes(4);
    const keys = createTransfer.mock.calls.map(
      (args) => (args[1] as { idempotencyKey: string }).idempotencyKey,
    );
    // The failed one and its second try carry the same key: paid once.
    expect(new Set(keys).size).toBe(3);

    // The Money screen shows where the money goes, cut down to the bank's name,
    // the last four digits and a masked holder name. Nothing else Stripe says
    // about the account leaves the server.
    retrieveAccount.mockResolvedValue({
      payouts_enabled: true,
      details_submitted: true,
      external_accounts: {
        data: [
          {
            object: "bank_account",
            bank_name: "First Bank",
            last4: "2744",
            account_holder_name: "Rosa Diaz",
            routing_number: "110000000",
          },
        ],
      },
    });
    const seen = await payments();
    expect(seen.account).toEqual({
      status: "ready",
      bank: { name: "First Bank", last4: "2744", holder: "R••• D•••" },
      canDisconnect: true,
    });
    expect(JSON.stringify(seen)).not.toContain("110000000");
    expect(JSON.stringify(seen)).not.toContain("Rosa Diaz");

    // Disconnecting is for the business's admins. What is owed is sent to the
    // account first, and then the business has no account.
    const disconnect = (token: string) =>
      call(`/business/walls/${wallId}/payout-account`, {
        method: "DELETE",
        token,
      });
    expect((await disconnect(sam.token)).status).toBe(403);
    await db.insert(schema.wallUnits).values({
      itemId: coffee,
      giftId: gift?.id,
      status: "redeemed",
      redeemedAt: new Date(),
    });
    const before = createTransfer.mock.calls.length;
    expect((await disconnect(owner.token)).status).toBe(200);
    expect(createTransfer).toHaveBeenCalledTimes(before + 1);
    expect(createTransfer.mock.calls.at(-1)?.[0]).toMatchObject({
      destination: "acct_1",
    });
    expect((await payments()).account).toEqual({
      status: "not_set_up",
      bank: null,
      canDisconnect: false,
    });
    expect((await disconnect(owner.token)).status).toBe(404);

    // Connecting again makes a new Stripe account, never the old one back.
    createAccount.mockResolvedValue({ id: "acct_2" });
    expect((await link()).status).toBe(200);
    expect(createAccount.mock.calls.at(-1)?.[1]).toEqual({
      idempotencyKey: `payout-account-${wallId}-1`,
    });
  });
});

describe("an admin putting gifts of money to work", () => {
  const adminCookie = async () => {
    const setup = await call("/admin/api/setup", {
      body: {
        email: ADMIN,
        password: "a long enough password",
        setupCode: env.ADMIN_SETUP_CODE,
      },
    });
    const entry = setup.ok
      ? setup
      : await call("/admin/api/login", {
          body: { email: ADMIN, password: "a long enough password" },
        });
    return (entry.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
  };
  // A paid gift of money, for a city or for anywhere.
  let paidCount = 0;
  const give = async (
    token: string,
    giftCents: number,
    area?: { city: string; state: string },
  ) => {
    const { giftId } = await json<{ giftId: string }>(
      call("/gifts", {
        token,
        body: {
          requestId: crypto.randomUUID(),
          tipPercent: 0,
          giftCents,
          area,
        },
      }),
    );
    paidCount += 1;
    await hook({
      id: `evt_pool_${paidCount}`,
      type: "payment_intent.succeeded",
      data: { object: { id: `pi_pool_${paidCount}`, metadata: { giftId } } },
    });
    return giftId;
  };
  type AdminGifts = {
    areas: { area: string | null; giftCents: number; appliedCents: number }[];
    gifts: {
      id: string;
      area: string | null;
      appliedCents: number;
      cityAssigned: boolean;
      applications: { id: string; cents: number; purpose: string }[];
    }[];
  };

  it("covers items at a business from gifts, pays the business at hand-over, and takes it back only while unclaimed", async () => {
    await saveSettings();
    const cookie = await adminCookie();
    const { wallId, owner, addItem } = await managedWall();
    const coffee = await addItem({ name: "Coffee", priceCents: 300 });
    const free = await addItem({ name: "Water", priceCents: 0 });
    const giver = await person("giver@example.org");
    const first = await give(giver.token, 500);
    const second = await give(giver.token, 500);
    const atlanta = await give(giver.token, 400, {
      city: "Atlanta",
      state: "GA",
    });
    const cover = (body: object, who = cookie) =>
      call("/admin/api/gifts/apply-business", { body, cookie: who });
    const list = () => json<AdminGifts>(call("/admin/api/gifts", { cookie }));
    const available = async () =>
      (await wallOf(wallId)).items.find((item) => item.id === coffee)
        ?.available;

    expect(
      (await cover({ area: null, itemId: coffee, quantity: 1 }, "")).status,
    ).toBe(401);
    // The businesses and priced items an admin can choose from.
    const places = await json<{
      places: { id: string; area: string; items: { id: string }[] }[];
    }>(call("/admin/api/gifts/places", { cookie }));
    expect(places.places).toMatchObject([
      { id: wallId, area: "Atlanta, GA", items: [{ id: coffee }] },
    ]);
    // Not an item with no price, not more than there is, not another city's gifts.
    expect(
      (await cover({ area: null, itemId: free, quantity: 1 })).status,
    ).toBe(404);
    expect(
      (await cover({ area: null, itemId: coffee, quantity: 4 })).status,
    ).toBe(409);
    expect(
      (await cover({ area: "Macon, GA", itemId: coffee, quantity: 1 })).status,
    ).toBe(422);
    expect(await available()).toBe(0);

    // Three coffees, $9: all of the oldest gift and part of the next.
    sent.length = 0;
    const done = await cover({ area: null, itemId: coffee, quantity: 3 });
    expect(done.status).toBe(200);
    expect(await done.json()).toEqual({ ok: true, gifts: 2, cents: 900 });
    expect(await available()).toBe(3);
    const after = await list();
    expect(after.gifts.find((gift) => gift.id === first)?.appliedCents).toBe(
      500,
    );
    expect(after.gifts.find((gift) => gift.id === second)).toMatchObject({
      appliedCents: 400,
      applications: [{ cents: 400, purpose: "business" }],
    });
    expect(after.areas.find((one) => one.area === null)).toMatchObject({
      giftCents: 1000,
      appliedCents: 900,
    });
    // The business is told, and not who gave.
    expect(sent.map((mail) => mail.subject)).toEqual([
      "3 × Coffee was covered at Corner Cafe",
    ]);
    expect(JSON.stringify(sent)).not.toContain("giver@");
    // A city's gifts are used at a business in that city.
    expect(
      (await cover({ area: "atlanta, ga", itemId: coffee, quantity: 1 }))
        .status,
    ).toBe(200);
    expect(await available()).toBe(4);
    expect(
      (await list()).gifts.find((gift) => gift.id === atlanta)?.appliedCents,
    ).toBe(300);

    // Taken back whole while nobody has claimed: the item comes off the wall.
    const cityUse = (await list()).gifts.find((gift) => gift.id === atlanta)
      ?.applications[0];
    const undo = (giftId: string, useId?: string) =>
      call(`/admin/api/gifts/${giftId}/apply/${useId}`, {
        method: "DELETE",
        cookie,
      });
    expect((await undo(atlanta, cityUse?.id)).status).toBe(200);
    expect(await available()).toBe(3);
    expect(
      (await list()).gifts.find((gift) => gift.id === atlanta)?.appliedCents,
    ).toBe(0);

    // Claimed and handed over: the business is paid the item's price, from
    // Coverdit's balance, once.
    await db
      .update(schema.signups)
      .set({ stripeAccountId: "acct_9", stripePayoutsReady: true })
      .where(eq(schema.signups.id, wallId));
    createTransfer.mockReset();
    createTransfer.mockImplementation(async () => ({
      id: `tr_pool_${createTransfer.mock.calls.length}`,
    }));
    const neighbor = await person("neighbor@example.org");
    const ticket = await json<Ticket>(
      call(`/wall/items/${coffee}/claim`, {
        method: "POST",
        token: neighbor.token,
      }),
    );
    // Not while one of them is held, and not once one is handed over.
    const use = (await list()).gifts.find((gift) => gift.id === second)
      ?.applications[0];
    expect((await undo(second, use?.id)).status).toBe(409);
    expect(
      (
        await call(`/business/walls/${wallId}/redeem`, {
          token: owner.token,
          body: { code: ticket.code },
        })
      ).status,
    ).toBe(200);
    expect(createTransfer).toHaveBeenCalledTimes(1);
    expect(createTransfer.mock.calls[0]?.[0]).toMatchObject({
      amount: 300,
      destination: "acct_9",
    });
    expect(createTransfer.mock.calls[0]?.[0]).not.toHaveProperty(
      "source_transaction",
    );
    expect((await undo(second, use?.id)).status).toBe(409);
    expect(await available()).toBe(2);
    // The business's Money screen and the admin's view count them at the price.
    const money = await json<{
      handedOverCents: number;
      waitingCents: number;
      paidOutCents: number;
    }>(call(`/business/walls/${wallId}/payments`, { token: owner.token }));
    expect(money).toMatchObject({
      handedOverCents: 300,
      waitingCents: 600,
      paidOutCents: 300,
    });
    const seen = await json<{
      totals: { givenCents: number; waiting: number; handed: number };
      gifts: { quantity: number; giftCents: number; giverEmail: null }[];
    }>(call(`/admin/api/signups/${wallId}/money`, { cookie }));
    expect(seen.totals).toMatchObject({
      givenCents: 900,
      waiting: 2,
      handed: 1,
    });
    expect(seen.gifts).toMatchObject([
      { quantity: 3, giftCents: 900, giverEmail: null },
    ]);
  });

  it("moves a gift with no city to a city and back, but never one the giver chose or one already applied", async () => {
    await saveSettings();
    const cookie = await adminCookie();
    await managedWall();
    const giver = await person("giver@example.org");
    const anywhere = await give(giver.token, 500);
    const chosen = await give(giver.token, 500, {
      city: "Atlanta",
      state: "GA",
    });
    const move = (id: string, area: object | null, who = cookie) =>
      call(`/admin/api/gifts/${id}/city`, {
        method: "PUT",
        body: { area },
        cookie: who,
      });
    const gift = async (id: string) =>
      (await json<AdminGifts>(call("/admin/api/gifts", { cookie }))).gifts.find(
        (one) => one.id === id,
      );
    const atlanta = { city: "atlanta", state: "ga" };

    expect((await move(anywhere, atlanta, "")).status).toBe(401);
    // Only a city where an approved business is.
    expect((await move(anywhere, { city: "Macon", state: "GA" })).status).toBe(
      422,
    );
    expect((await move(anywhere, atlanta)).status).toBe(200);
    expect(await gift(anywhere)).toMatchObject({
      area: "Atlanta, GA",
      cityAssigned: true,
    });
    expect((await move(anywhere, null)).status).toBe(200);
    expect(await gift(anywhere)).toMatchObject({
      area: null,
      cityAssigned: false,
    });
    // The giver's own choice stays.
    expect((await move(chosen, null)).status).toBe(422);
    // Not once any of it is applied.
    await call(`/admin/api/gifts/${anywhere}/apply`, {
      body: { cents: 100 },
      cookie,
    });
    expect((await move(anywhere, atlanta)).status).toBe(409);
  });
});

describe("a business that confirms each pickup itself", () => {
  type Held = Ticket & {
    approval: string;
    offer: { pickupAt: string | null; itemName: string | null } | null;
    insteadOf: string | null;
  };
  // One person claims several times in these tests.
  const roomy = {
    ownStockEnabled: true,
    maxActiveTickets: 5,
    maxClaimsPerDay: 5,
  };
  const setUp = async (wall: object = {}) => {
    await saveSettings({ ...roomy, ...wall });
    const made = await managedWall();
    const coffee = await made.addItem({ name: "Coffee", priceCents: 300 });
    const tea = await made.addItem({ name: "Tea", priceCents: 300 });
    await made.stock(coffee, 3);
    const ana = await person("ana@example.org");
    const claim = () =>
      json<Held>(
        call(`/wall/items/${coffee}/claim`, {
          method: "POST",
          token: ana.token,
        }),
      );
    const mine = async () =>
      (await json<{ tickets: Held[] }>(call("/tickets", { token: ana.token })))
        .tickets;
    const answer = (unitId: string, body: object, token = made.owner.token) =>
      call(`/business/walls/${made.wallId}/holds/${unitId}`, { token, body });
    const mode = (value: string, token = made.owner.token) =>
      call(`/business/walls/${made.wallId}/approval`, {
        method: "PUT",
        token,
        body: { mode: value },
      });
    const walls = async () =>
      (
        await json<{
          walls: {
            approval: string;
            approvalAllowed: boolean;
            items: { id: string; name: string }[];
            holds: {
              id: string;
              itemName: string;
              itemId: string | null;
              approval: string;
              offer: object | null;
              insteadOf: string | null;
              offerUntil: string | null;
            }[];
          }[];
        }>(call("/business", { token: made.owner.token }))
      ).walls[0];
    return { ...made, coffee, tea, ana, claim, mine, answer, mode, walls };
  };

  it("confirms a claim at once unless the business chose to confirm each one", async () => {
    const { claim, mode, walls, ana, wallId } = await setUp();
    expect(await walls()).toMatchObject({
      approval: "auto",
      approvalAllowed: true,
    });
    expect((await claim()).approval).toBe("confirmed");
    // Only someone who runs the business changes this.
    const sam = await person("sam@example.org");
    await db
      .insert(schema.wallManagers)
      .values({ signupId: wallId, userId: sam.id, role: "employee" });
    expect((await mode("manual", sam.token)).status).toBe(403);
    expect((await mode("manual", ana.token)).status).toBe(404);
    expect((await mode("sometimes")).status).toBe(400);
    expect((await mode("manual")).status).toBe(200);
    expect((await walls())?.approval).toBe("manual");
    sent.length = 0;
    const waiting = await claim();
    expect(waiting.approval).toBe("pending");
    // The business is asked, and told how long until it confirms itself.
    expect(sent.at(-1)?.text).toContain("It confirms itself in 15 minutes");
    expect((await walls())?.holds.map((hold) => hold.approval).sort()).toEqual([
      "confirmed",
      "pending",
    ]);
  });

  it("lets the business confirm, and confirms by itself when it does not answer", async () => {
    const { claim, mode, mine, answer, ana } = await setUp();
    await mode("manual");
    const first = await claim();
    // Not a neighbor, and not a ticket that is not there.
    expect(
      (await answer(first.id, { action: "approve" }, ana.token)).status,
    ).toBe(404);
    expect(
      (await answer(crypto.randomUUID(), { action: "approve" })).status,
    ).toBe(404);
    expect((await answer(first.id, { action: "maybe" })).status).toBe(400);
    expect((await answer(first.id, { action: "approve" })).status).toBe(200);
    expect((await mine())[0]?.approval).toBe("confirmed");

    const second = await claim();
    expect(second.approval).toBe("pending");
    await db
      .update(schema.wallUnits)
      .set({ approvalAt: new Date(Date.now() - 16 * 60_000) })
      .where(eq(schema.wallUnits.id, second.id));
    expect(
      (await mine()).find((ticket) => ticket.id === second.id)?.approval,
    ).toBe("confirmed");
  });

  it("lets the business suggest another time, which the person accepts or lets go", async () => {
    const { claim, mode, mine, answer, walls, ana, coffee, wallId } =
      await setUp();
    await mode("manual");
    const ticket = await claim();
    const until = (await walls())?.holds[0]?.offerUntil ?? "";
    expect(new Date(until).getTime()).toBeGreaterThan(Date.now());
    // Not a time that has gone, and not one past the end.
    expect(
      (
        await answer(ticket.id, {
          action: "time",
          pickupAt: new Date(Date.now() - 3_600_000).toISOString(),
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await answer(ticket.id, {
          action: "time",
          pickupAt: new Date(
            new Date(until).getTime() + 3_600_000,
          ).toISOString(),
        })
      ).status,
    ).toBe(400);
    const at = new Date(Date.now() + 90 * 60_000).toISOString();
    expect(
      (await answer(ticket.id, { action: "time", pickupAt: at })).status,
    ).toBe(200);
    const offered = (await mine())[0];
    expect(offered).toMatchObject({
      approval: "offer",
      offer: { pickupAt: at, itemName: null },
      pickupAt: null,
    });
    // Held through the suggested time while they decide.
    expect(new Date(offered?.expiresAt ?? 0).getTime()).toBeGreaterThanOrEqual(
      new Date(at).getTime(),
    );
    // Only whoever holds it says yes.
    const ben = await person("ben@example.org");
    const accept = (token: string) =>
      call(`/tickets/${ticket.id}/offer`, { method: "POST", token });
    expect((await accept(ben.token)).status).toBe(404);
    const yes = await accept(ana.token);
    expect(yes.status).toBe(200);
    expect(await yes.json()).toMatchObject({
      approval: "confirmed",
      offer: null,
      pickupAt: at,
    });
    expect((await accept(ana.token)).status).toBe(404);

    // Turning a suggestion down is letting the item go: it is back on the wall.
    const next = await claim();
    await answer(next.id, { action: "time", pickupAt: at });
    expect(
      (
        await call(`/tickets/${next.id}`, {
          method: "DELETE",
          token: ana.token,
        })
      ).status,
    ).toBeLessThan(300);
    expect(
      (await wallOf(wallId)).items.find((item) => item.id === coffee)
        ?.available,
    ).toBe(2);
  });

  it("lets the business offer another item, handed over in its place", async () => {
    const {
      claim,
      mode,
      mine,
      answer,
      walls,
      ana,
      coffee,
      tea,
      wallId,
      owner,
    } = await setUp();
    await mode("manual");
    const ticket = await claim();
    // Another item of its own, not the same one and not someone else's.
    expect(
      (await answer(ticket.id, { action: "item", itemId: coffee })).status,
    ).toBe(404);
    const other = await managedWall("Other Cafe");
    const theirs = await other.addItem({ name: "Soup", priceCents: 500 });
    expect(
      (await answer(ticket.id, { action: "item", itemId: theirs })).status,
    ).toBe(404);
    expect(
      (await answer(ticket.id, { action: "item", itemId: tea })).status,
    ).toBe(200);
    expect((await mine())[0]).toMatchObject({
      itemName: "Coffee",
      approval: "offer",
      offer: { pickupAt: null, itemName: "Tea" },
    });
    const yes = await json<Held>(
      call(`/tickets/${ticket.id}/offer`, { method: "POST", token: ana.token }),
    );
    expect(yes).toMatchObject({
      itemName: "Tea",
      insteadOf: "Coffee",
      approval: "confirmed",
    });
    expect((await walls())?.holds[0]).toMatchObject({
      itemName: "Tea",
      insteadOf: "Coffee",
    });
    // The picture is of what they will be handed.
    const swapped = await walls();
    expect(swapped?.holds[0]?.itemId).toBe(
      swapped?.items.find((item) => item.name === "Tea")?.id,
    );
    // The counter is told what to hand over.
    const handed = await call(`/business/walls/${wallId}/redeem`, {
      token: owner.token,
      body: { code: ticket.code },
    });
    expect(await handed.json()).toEqual({ itemName: "Tea" });
    // The next person to claim a coffee gets a coffee.
    expect((await claim()).itemName).toBe("Coffee");
  });

  it("does none of it while an admin has switched it off", async () => {
    const { claim, mode, answer, walls } = await setUp();
    await mode("manual");
    await saveSettings({ ...roomy, approvalEnabled: false });
    expect(await walls()).toMatchObject({
      approval: "auto",
      approvalAllowed: false,
    });
    const ticket = await claim();
    expect(ticket.approval).toBe("confirmed");
    expect((await answer(ticket.id, { action: "approve" })).status).toBe(403);
    expect((await mode("auto")).status).toBe(403);
  });
});

describe("a business made for testing", () => {
  const adminCookie = async () => {
    const setup = await call("/admin/api/setup", {
      body: {
        email: ADMIN,
        password: "a long enough password",
        setupCode: env.ADMIN_SETUP_CODE,
      },
    });
    const entry = setup.ok
      ? setup
      : await call("/admin/api/login", {
          body: { email: ADMIN, password: "a long enough password" },
        });
    return (entry.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
  };
  type Named = { id: string; name: string; test: boolean };

  it("is shown only to testers, who can claim there, and stays out of the public lists", async () => {
    await saveSettings();
    const cookie = await adminCookie();
    const made = await managedWall("Practice Cafe");
    const coffee = await made.addItem({ name: "Coffee", priceCents: 300 });
    await made.stock(coffee, 2);
    const real = await business("Real Bakery");
    const ana = await person("ana@example.org");
    const tess = await person("tess@example.org");

    // Only an admin marks either, and each is written down.
    expect(
      (
        await call(`/admin/api/signups/${made.wallId}/test`, {
          method: "PUT",
          body: { on: true },
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await call(`/admin/api/signups/${made.wallId}/test`, {
          method: "PUT",
          cookie,
          body: { on: true },
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await call(`/admin/api/users/${tess.id}/tester`, {
          method: "PUT",
          cookie,
          body: { on: true },
        })
      ).status,
    ).toBe(200);
    const audit = await json<{ entries: { action: string }[] }>(
      call("/admin/api/audit", { cookie }),
    );
    expect(audit.entries.map((entry) => entry.action)).toEqual(
      expect.arrayContaining(["signup_marked_test", "user_made_tester"]),
    );
    const listed = await json<{
      signups: { id: string; isTest: boolean }[];
    }>(call("/admin/api/signups", { cookie }));
    expect(listed.signups.find((s) => s.id === made.wallId)?.isTest).toBe(true);

    // Signed out and to anyone else: not on the map, not on Give, no wall.
    const seen = async (path: string, key: string, token?: string) =>
      (
        (await json<Record<string, Named[]>>(call(path, { token })))[key] ?? []
      ).map((place) => place.id);
    for (const token of [undefined, ana.token]) {
      expect(await seen("/merchants", "merchants", token)).toEqual([real]);
      expect(await seen("/give/places", "places", token)).not.toContain(
        made.wallId,
      );
      expect(
        (await call(`/merchants/${made.wallId}/wall`, { token })).status,
      ).toBe(404);
    }
    expect(
      (
        await call(`/wall/items/${coffee}/claim`, {
          method: "POST",
          token: ana.token,
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await call("/gifts", {
          token: ana.token,
          body: {
            requestId: crypto.randomUUID(),
            giftCents: 300,
            tipPercent: 0,
            coverFee: false,
            itemId: coffee,
            quantity: 1,
          },
        })
      ).status,
    ).toBe(404);
    const partners = await json<{ partners: { id: string }[] }>(
      call("/partners"),
    );
    expect(JSON.stringify(partners)).not.toContain(made.wallId);

    // A tester sees it, named as a test, in a list nobody else is handed.
    const map = await call("/merchants", { token: tess.token });
    expect(map.headers.get("cache-control")).toBe("private, no-store");
    const places = (await json<{ merchants: Named[] }>(map)).merchants;
    expect(places.map((place) => place.id).sort()).toEqual(
      [real, made.wallId].sort(),
    );
    const practice = places.find((place) => place.id === made.wallId);
    expect(practice).toMatchObject({
      name: "Practice Cafe (test)",
      test: true,
    });
    const wall = await json<{ merchant: Named }>(
      call(`/merchants/${made.wallId}/wall`, { token: tess.token }),
    );
    expect(wall.merchant.name).toBe("Practice Cafe (test)");
    const me = await json<{ tester: boolean }>(
      call("/auth/me", { token: tess.token }),
    );
    expect(me.tester).toBe(true);

    // And claims there like anywhere else; the business hands it over.
    const ticket = await json<Ticket>(
      call(`/wall/items/${coffee}/claim`, {
        method: "POST",
        token: tess.token,
      }),
    );
    expect(ticket.code).toBeTruthy();
    expect(
      (
        await call(`/business/walls/${made.wallId}/redeem`, {
          token: made.owner.token,
          body: { code: ticket.code },
        })
      ).status,
    ).toBe(200);

    // The mark comes off, and everyone sees it again.
    await call(`/admin/api/signups/${made.wallId}/test`, {
      method: "PUT",
      cookie,
      body: { on: false },
    });
    expect(await seen("/merchants", "merchants")).toContain(made.wallId);
  });
});
