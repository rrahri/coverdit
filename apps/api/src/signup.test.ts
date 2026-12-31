import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  DEFAULT_APP_SETTINGS,
  EMAIL_FORMAT,
  emailSuggestion,
} from "@coverdit/shared";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import * as schema from "./db/schema";
import { signupConfirmation } from "./lib/emails/signupConfirmation";
import { cleanSuggestion, pageText, safeUrl } from "./lib/prefill";

// An in-memory Postgres with the real migrations, as in the other API tests.
const pg = new PGlite();
const db = drizzle(pg, { schema });
vi.mock("./db/client", () => ({ getDb: () => db }));
vi.mock("./lib/geocode", () => ({ geocode: async () => null }));

const { app } = await import("./index");

type Sent = { to: string; subject: string; html: string; text: string };
const sent: Sent[] = [];
const env = {
  DATABASE_URL: "unused",
  OPENROUTER_API_KEY: "sk-or-test",
  EMAIL: {
    send: async (message: Sent) => {
      sent.push(message);
      return { messageId: "m1" };
    },
  },
  ASSETS: { fetch: async () => new Response("no file", { status: 404 }) },
};

const call = (
  path: string,
  body?: unknown,
  extra: object = env,
  ip = "1.1.1.1",
) =>
  app.request(
    path,
    {
      method: body ? "POST" : "GET",
      headers: { "content-type": "application/json", "cf-connecting-ip": ip },
      body: body ? JSON.stringify(body) : undefined,
    },
    extra,
  );

const shop = (email = "shop@example.org") => ({
  kind: "organization",
  email,
  organizationName: "Corner <b>Grocer</b>",
  organizationType: "one_location",
  contactName: "Sam Lee",
  address: "230 Auburn Ave NE",
  city: "Atlanta",
  state: "GA",
  postalCode: "30303",
  category: "grocery",
  hours: "Mon-Fri 8am-6pm",
});

const settings = (business: object) =>
  db
    .insert(schema.settings)
    .values({ key: "app", value: { ...DEFAULT_APP_SETTINGS, business } })
    .onConflictDoUpdate({
      target: schema.settings.key,
      set: { value: { ...DEFAULT_APP_SETTINGS, business } },
    });

beforeAll(async () => {
  const dir = join(__dirname, "..", "drizzle");
  for (const file of readdirSync(dir)
    .filter((name) => name.endsWith(".sql"))
    .sort()) {
    for (const statement of readFileSync(join(dir, file), "utf8").split(
      "--> statement-breakpoint",
    )) {
      if (statement.trim()) await pg.exec(statement);
    }
  }
});

beforeEach(async () => {
  await db.delete(schema.signups);
  await db.delete(schema.settings);
  await db.delete(schema.prefillRequests);
  sent.length = 0;
});
afterEach(() => vi.unstubAllGlobals());

describe("the email a business gets after signing up", () => {
  it("is sent once, to the address given, with what a stranger typed made safe", async () => {
    expect((await call("/signups", shop())).status).toBe(200);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.to).toBe("shop@example.org");
    expect(sent[0]?.subject).toContain("Corner");
    expect(sent[0]?.html).toContain("Corner &lt;b&gt;Grocer&lt;/b&gt;");
    expect(sent[0]?.html).not.toContain("<b>Grocer</b>");
    expect(sent[0]?.html).toContain("You are signed up, Sam.");
    // The business can get its wall ready straight away: the email carries a
    // one-time code and a link, and only a hash of the code is kept.
    expect(sent[0]?.text).toContain("Get your wall ready");
    const code = /code: ([A-Z2-9]{4})-([A-Z2-9]{4})/.exec(sent[0]?.text ?? "");
    expect(code).not.toBeNull();
    expect(sent[0]?.text).toContain(
      `https://coverdit.org/invite?email=shop%40example.org&code=${code?.[1]}${code?.[2]}`,
    );
    const invites = await db.select().from(schema.wallInvites);
    expect(invites).toHaveLength(1);
    expect(JSON.stringify(invites)).not.toContain(`${code?.[1]}${code?.[2]}`);

    // Signing up again changes the sign-up but sends nothing more.
    expect((await call("/signups", shop())).status).toBe(200);
    expect(sent).toHaveLength(1);
    const [row] = await db.select().from(schema.signups);
    expect(row?.hours).toBe("Mon-Fri 8am-6pm");
  });

  it("is not sent to givers or neighbors, or when an admin switches it off", async () => {
    await call("/signups", { kind: "donor", email: "giver@example.org" });
    expect(sent).toHaveLength(0);
    await settings({ confirmationEmailEnabled: false });
    await call("/signups", shop("other@example.org"));
    expect(sent).toHaveLength(0);
  });

  it("never stops a sign-up when no email service is set up or it fails", async () => {
    const { EMAIL: _, ...without } = env;
    expect(
      (await call("/signups", shop("a@example.org"), without)).status,
    ).toBe(200);
    const failing = {
      ...env,
      EMAIL: {
        send: async () => {
          throw new Error("down");
        },
      },
    };
    expect(
      (await call("/signups", shop("b@example.org"), failing)).status,
    ).toBe(200);
    expect(await db.select().from(schema.signups)).toHaveLength(2);
  });

  it("goes through Resend instead when that is the chosen service", async () => {
    const posted: { url: string; body: { to: string[]; from: string } }[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      posted.push({ url, body: JSON.parse(String(init.body)) });
      return new Response("{}", { status: 200 });
    });
    await call("/signups", shop(), {
      ...env,
      RESEND_API_KEY: "re_test",
      EMAIL_PROVIDER: "resend",
      EMAIL_FROM: "Coverdit <hi@coverdit.org>",
    });
    expect(sent).toHaveLength(0);
    expect(posted[0]?.url).toBe("https://api.resend.com/emails");
    expect(posted[0]?.body.to).toEqual(["shop@example.org"]);
    expect(posted[0]?.body.from).toBe("Coverdit <hi@coverdit.org>");
  });

  it("has a plain-text copy and no raw markup from the form", () => {
    const email = signupConfirmation({
      to: "a@example.org",
      contactName: "",
      organizationName: 'A "quoted" & <i>odd</i> name',
      contactEmail: "hello@coverdit.org",
    });
    expect(email.html).toContain("You are signed up, there.");
    expect(email.html).toContain(
      "&quot;quoted&quot; &amp; &lt;i&gt;odd&lt;/i&gt;",
    );
    expect(email.text).toContain("hello@coverdit.org");
  });
});

describe("a mistyped email address", () => {
  it("is refused before anything is saved or sent, with the address that was meant", async () => {
    for (const bad of [
      "shop@example.con",
      "shop@gmial.com",
      "shop@example",
      "shop@@example.org",
      "shop @example.org",
      "shop@example.c0m",
    ]) {
      const response = await call("/signups", shop(bad));
      expect(response.status, bad).toBe(400);
      expect(await response.json()).toMatchObject({ fields: ["email"] });
    }
    expect(await db.select().from(schema.signups)).toHaveLength(0);
    expect(sent).toHaveLength(0);

    expect(emailSuggestion("Shop@Example.con")).toBe("shop@example.com");
    expect(emailSuggestion("shop@gmial.com")).toBe("shop@gmail.com");
    expect(emailSuggestion("shop@example.ogr")).toBe("shop@example.org");
    // Real endings that look like slips are left alone.
    for (const fine of [
      "shop@example.co",
      "shop@example.cm",
      "shop@example.org",
      "first.last+tag@mail.example.co.uk",
    ]) {
      expect(emailSuggestion(fine), fine).toBeNull();
      expect(EMAIL_FORMAT.test(fine), fine).toBe(true);
    }
    expect((await call("/signups", shop())).status).toBe(200);
  });

  it("stops a new account, but never a sign-in to one that exists", async () => {
    const signIn = (email: string, create: boolean) =>
      call("/auth/sign-in", {
        provider: "password",
        email,
        password: "correct horse",
        create,
      });
    expect((await signIn("ana@example.con", true)).status).toBe(400);
    // Not refused for its shape: it simply matches no account.
    expect((await signIn("ana@example.con", false)).status).toBe(401);
    expect((await signIn("ana@example.com", true)).status).toBe(200);
  });
});

describe("the kind of place", () => {
  it("takes the new kinds, and keeps a typed kind only for Something else", async () => {
    expect(
      (
        await call("/signups", {
          ...shop("farm@example.org"),
          category: "farm",
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await call("/signups", {
          ...shop("gas@example.org"),
          category: "gas_station",
          categoryOther: "ignored",
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await call("/signups", {
          ...shop("bikes@example.org"),
          category: "other",
          categoryOther: "  Bike repair shop ",
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await call("/signups", {
          ...shop("long@example.org"),
          category: "other",
          categoryOther: "x".repeat(61),
        })
      ).status,
    ).toBe(400);
    const rows = await db.select().from(schema.signups);
    const typed = Object.fromEntries(
      rows.map((row) => [row.email, [row.category, row.categoryOther]]),
    );
    expect(typed).toEqual({
      "farm@example.org": ["farm", null],
      "gas@example.org": ["gas_station", null],
      "bikes@example.org": ["other", "Bike repair shop"],
    });
  });
});

describe("filling the sign-up form from a website", () => {
  const PAGE = `<html><head><title>Corner Cafe | Atlanta</title>
    <meta name="description" content="Breakfast and coffee on Auburn Avenue.">
    <script>ignore_me()</script><style>.x{}</style>
    <script type="application/ld+json">{"@type":"CafeOrCoffeeShop","telephone":"404-555-0101"}</script>
    </head><body><h1>Corner Cafe</h1><p>230 Auburn Ave NE, Atlanta, GA 30303</p>
    <p>Open Mon&ndash;Fri 7am to 3pm</p></body></html>`;
  const answer = {
    organizationName: "Corner Cafe",
    address: "230 Auburn Ave NE",
    city: "Atlanta",
    state: "ga",
    postalCode: "30303-1234",
    phone: "404-555-0101",
    hours: "Mon-Fri 7am-3pm",
    description: "Breakfast and coffee on <b>Auburn</b> Avenue.",
    category: "nightclub",
  };
  const asked: { url: string; body?: string }[] = [];
  const stub = (
    page: Response | (() => Response) = new Response(PAGE, {
      headers: { "content-type": "text/html" },
    }),
  ) =>
    vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      asked.push({ url, body: init?.body ? String(init.body) : undefined });
      if (url.startsWith("https://openrouter.ai/")) {
        return Response.json({
          choices: [{ message: { content: JSON.stringify(answer) } }],
        });
      }
      return typeof page === "function" ? page() : page.clone();
    });
  beforeEach(() => {
    asked.length = 0;
  });

  it("is offered only when the key is set and an admin has it on", async () => {
    const status = async (extra: object = env) =>
      (
        (await (await call("/signup-prefill", undefined, extra)).json()) as {
          enabled: boolean;
        }
      ).enabled;
    expect(await status()).toBe(true);
    const { OPENROUTER_API_KEY: _, ...without } = env;
    expect(await status(without)).toBe(false);
    expect(
      (await call("/signup-prefill", { url: "cornercafe.com" }, without))
        .status,
    ).toBe(503);
    await settings({ prefillEnabled: false });
    expect(await status()).toBe(false);
  });

  it("reads the page, asks the model, and tidies what comes back", async () => {
    stub();
    const response = await call("/signup-prefill", { url: "cornercafe.com" });
    expect(response.status).toBe(200);
    const { suggestion } = (await response.json()) as {
      suggestion: Record<string, string | null>;
    };
    expect(suggestion).toEqual({
      organizationName: "Corner Cafe",
      address: "230 Auburn Ave NE",
      city: "Atlanta",
      state: "GA",
      postalCode: "30303",
      phone: "404-555-0101",
      hours: "Mon-Fri 7am-3pm",
      description: "Breakfast and coffee on b Auburn /b Avenue.",
      category: null,
    });
    expect(asked[0]?.url).toBe("https://cornercafe.com/");
    const sentToModel = JSON.parse(asked[1]?.body ?? "{}");
    expect(sentToModel.model).toBe("anthropic/claude-haiku-5.5");
    const text = sentToModel.messages[1].content as string;
    expect(text).toContain("230 Auburn Ave NE");
    expect(text).toContain("404-555-0101");
    expect(text).not.toContain("ignore_me");
  });

  it("refuses addresses that are not public websites, and follows redirects only to ones that are", async () => {
    for (const url of [
      "http://localhost/admin",
      "https://127.0.0.1/",
      "https://printer.local/",
      "https://coverdit.org/admin",
      "https://user:pass@example.com/",
      "https://example.com:8443/",
      "ftp://example.com/",
    ]) {
      expect(safeUrl(url), url).toBeNull();
    }
    expect(safeUrl("https://cornercafe.com/about")?.hostname).toBe(
      "cornercafe.com",
    );

    stub(
      () =>
        new Response(null, {
          status: 302,
          headers: { location: "http://localhost/secret" },
        }),
    );
    const inward = await call("/signup-prefill", {
      url: "https://example.com",
    });
    expect(inward.status).toBe(422);
    expect(asked.some((request) => request.url.includes("localhost"))).toBe(
      false,
    );

    stub(
      new Response("%PDF", { headers: { "content-type": "application/pdf" } }),
    );
    expect(
      (await call("/signup-prefill", { url: "https://example.com/menu.pdf" }))
        .status,
    ).toBe(422);
  });

  it("stops one visitor after a few, and everyone at the admin's daily limit", async () => {
    stub();
    for (let i = 0; i < 5; i++) {
      expect(
        (await call("/signup-prefill", { url: "cornercafe.com" })).status,
      ).toBe(200);
    }
    expect(
      (await call("/signup-prefill", { url: "cornercafe.com" })).status,
    ).toBe(429);
    expect(
      (await call("/signup-prefill", { url: "cornercafe.com" }, env, "2.2.2.2"))
        .status,
    ).toBe(200);
    await settings({ prefillDailyLimit: 6 });
    expect(
      (await call("/signup-prefill", { url: "cornercafe.com" }, env, "3.3.3.3"))
        .status,
    ).toBe(429);
    const rows = await db.select().from(schema.prefillRequests);
    expect(rows.every((row) => !row.visitorHash.includes("1.1.1.1"))).toBe(
      true,
    );
  });

  it("keeps page text short and drops what is not text", () => {
    const text = pageText(`${PAGE}<p>${"word ".repeat(20000)}</p>`);
    expect(text.length).toBeLessThanOrEqual(14000);
    expect(text).toContain("Title: Corner Cafe | Atlanta");
    expect(cleanSuggestion("nonsense").organizationName).toBeNull();
    expect(
      cleanSuggestion({ state: "Georgia", postalCode: "abc" }),
    ).toMatchObject({ state: null, postalCode: null });
  });
});
