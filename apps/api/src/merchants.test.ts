import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { beforeAll, describe, expect, it, vi } from "vitest";
import * as schema from "./db/schema";

const pg = new PGlite();
const db = drizzle(pg, { schema });
vi.mock("./db/client", () => ({ getDb: () => db }));

// Stands in for the Census geocoder. Each test says what it should answer.
const geocode = vi.fn();
vi.mock("./lib/geocode", () => ({ geocode }));

const { app } = await import("./index");

const ADA = "ada@example.org";
const env = {
  DATABASE_URL: "unused",
  STRIPE_SECRET_KEY: "unused",
  STRIPE_WEBHOOK_SECRET: "unused",
  ADMIN_EMAILS: ADA,
  ADMIN_SETUP_CODE: "correct-horse-battery-staple",
  ASSETS: { fetch: async () => new Response("no file", { status: 404 }) },
};

function call(
  path: string,
  options: { method?: string; body?: unknown; cookie?: string } = {},
) {
  return app.request(
    path,
    {
      method: options.method ?? (options.body ? "POST" : "GET"),
      headers: {
        "content-type": "application/json",
        ...(options.cookie ? { cookie: options.cookie } : {}),
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
    },
    env,
  );
}

const grocer = {
  kind: "organization",
  email: "owner@example.org",
  organizationName: "Corner Grocer",
  organizationType: "one_location",
  contactName: "Sam",
  address: "230 Auburn Ave NE",
  city: "Atlanta",
  state: "ga",
  postalCode: "30303",
  category: "grocery",
  websiteUrl: "https://grocer.example.org",
  description: "Fresh food on Auburn Avenue.",
};

type Merchant = {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  state: string;
  website: string | null;
  givesForFree: boolean;
  logoUrl: string | null;
};
const merchants = async () =>
  ((await (await call("/merchants")).json()) as { merchants: Merchant[] })
    .merchants;

let cookie = "";
const adminList = async () =>
  (
    (await (await call("/admin/api/signups", { cookie })).json()) as {
      signups: {
        id: string;
        organizationName: string | null;
        latitude: number | null;
        showOnMap: boolean;
        website: string | null;
      }[];
    }
  ).signups;
const idOf = async (name: string) =>
  (await adminList()).find((s) => s.organizationName === name)?.id ?? "";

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
  const setup = await call("/admin/api/setup", {
    body: {
      email: ADA,
      password: "a long enough password",
      setupCode: env.ADMIN_SETUP_CODE,
    },
  });
  cookie = (setup.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
});

describe("business sign-up", () => {
  it("needs an address, a state, a ZIP code and a category", async () => {
    const { address, category, ...missing } = grocer;
    const res = await call("/signups", { body: missing });
    expect(res.status).toBe(400);
    const { fields } = (await res.json()) as { fields: string[] };
    expect(fields).toEqual(expect.arrayContaining(["address", "category"]));

    for (const bad of [
      { state: "Georgia" },
      { postalCode: "abc" },
      { category: "casino" },
      { websiteUrl: "javascript:alert(1)" },
    ]) {
      expect(
        (await call("/signups", { body: { ...grocer, ...bad } })).status,
      ).toBe(400);
    }
    expect(geocode).not.toHaveBeenCalled();
  });

  it("stores the pin it finds, and is not on the map before approval", async () => {
    geocode.mockResolvedValueOnce({ latitude: 33.755, longitude: -84.38 });
    expect((await call("/signups", { body: grocer })).status).toBe(200);
    expect(geocode).toHaveBeenCalledWith(
      expect.objectContaining({ city: "Atlanta", state: "GA" }),
    );
    expect(await merchants()).toEqual([]);

    const row = (await adminList()).find(
      (s) => s.organizationName === "Corner Grocer",
    );
    expect(row?.latitude).toBe(33.755);
    expect(row?.website).toBe("https://grocer.example.org");
  });

  it("still accepts the sign-up when the address cannot be found", async () => {
    geocode.mockResolvedValueOnce(null);
    const res = await call("/signups", {
      body: {
        ...grocer,
        email: "pantry@example.org",
        organizationName: "Westside Pantry",
        organizationType: "gives_for_free",
        category: "pantry",
      },
    });
    expect(res.status).toBe(200);
  });

  it("lets a business from the old waitlist add its address by signing up again", async () => {
    await pg.exec(
      "insert into signups (kind, email, organization_name, organization_type) values ('organization', 'old@example.org', 'Old Waitlist Cafe', 'one_location')",
    );
    geocode.mockResolvedValueOnce({ latitude: 41.9, longitude: -87.6 });
    const res = await call("/signups", {
      body: {
        ...grocer,
        email: "old@example.org",
        organizationName: "Old Waitlist Cafe",
        category: "cafe",
      },
    });
    expect(res.status).toBe(200);
    const rows = (await adminList()).filter(
      (s) => s.organizationName === "Old Waitlist Cafe",
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.latitude).toBe(41.9);
  });

  it("does not look anything up for givers or people", async () => {
    geocode.mockClear();
    await call("/signups", {
      body: { kind: "donor", email: "giver@example.org" },
    });
    expect(geocode).not.toHaveBeenCalled();
  });
});

describe("partner map", () => {
  it("shows an approved business with a pin, and nothing private", async () => {
    const id = await idOf("Corner Grocer");
    await call(`/admin/api/signups/${id}/approve`, { method: "POST", cookie });

    const list = await merchants();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      name: "Corner Grocer",
      latitude: 33.755,
      longitude: -84.38,
      state: "GA",
      website: "https://grocer.example.org",
      givesForFree: false,
      logoUrl: null,
    });
    const text = JSON.stringify(list);
    expect(text).not.toContain("owner@example.org");
    expect(text).not.toContain("Sam");
  });

  it("leaves out an approved business that has no pin", async () => {
    const id = await idOf("Westside Pantry");
    await call(`/admin/api/signups/${id}/approve`, { method: "POST", cookie });
    expect((await merchants()).map((m) => m.name)).toEqual(["Corner Grocer"]);
  });

  it("lets an admin look the address up again", async () => {
    const id = await idOf("Westside Pantry");
    geocode.mockResolvedValueOnce(null);
    const miss = await call(`/admin/api/signups/${id}/geocode`, {
      method: "POST",
      cookie,
    });
    expect(miss.status).toBe(422);

    geocode.mockResolvedValueOnce({ latitude: 33.75, longitude: -84.41 });
    const hit = await call(`/admin/api/signups/${id}/geocode`, {
      method: "POST",
      cookie,
    });
    expect(hit.status).toBe(200);
    const pantry = (await merchants()).find(
      (m) => m.name === "Westside Pantry",
    );
    expect(pantry).toMatchObject({ latitude: 33.75, givesForFree: true });
  });

  it("lets an admin hide a business, show it again and move its pin", async () => {
    const id = await idOf("Corner Grocer");
    const map = (body: unknown) =>
      call(`/admin/api/signups/${id}/map`, { body, cookie });

    expect((await map({ showOnMap: false })).status).toBe(200);
    expect((await merchants()).map((m) => m.name)).toEqual(["Westside Pantry"]);

    expect((await map({ showOnMap: true })).status).toBe(200);
    expect((await map({ latitude: 33.76, longitude: -84.39 })).status).toBe(
      200,
    );
    const moved = (await merchants()).find((m) => m.name === "Corner Grocer");
    expect(moved).toMatchObject({ latitude: 33.76, longitude: -84.39 });

    expect((await map({ latitude: 33.76 })).status).toBe(400);
    expect((await map({ latitude: 120, longitude: 0 })).status).toBe(400);
  });

  it("refuses map changes from someone who is not signed in", async () => {
    const id = await idOf("Corner Grocer");
    for (const path of ["map", "geocode"]) {
      const res = await call(`/admin/api/signups/${id}/${path}`, {
        body: { showOnMap: false },
      });
      expect(res.status).toBe(401);
    }
    expect(await merchants()).toHaveLength(2);
  });

  it("does not let a repeat sign-up move an approved business", async () => {
    geocode.mockResolvedValueOnce({ latitude: 10, longitude: 10 });
    await call("/signups", {
      body: { ...grocer, address: "1 Somewhere Else", city: "Macon" },
    });
    const still = (await merchants()).find((m) => m.name === "Corner Grocer");
    expect(still).toMatchObject({ latitude: 33.76, longitude: -84.39 });
  });

  it("takes a business off the map when approval is removed", async () => {
    const id = await idOf("Corner Grocer");
    await call(`/admin/api/signups/${id}/unapprove`, {
      method: "POST",
      cookie,
    });
    expect((await merchants()).map((m) => m.name)).toEqual(["Westside Pantry"]);
  });
});
