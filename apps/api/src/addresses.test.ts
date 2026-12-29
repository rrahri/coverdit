import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./db/client", () => ({ getDb: () => ({}) }));
const { app } = await import("./index");
const { toSuggestions, fromCensus } = await import("./lib/addressSuggest");

const env = {
  DATABASE_URL: "unused",
  ASSETS: { fetch: async () => new Response("no file", { status: 404 }) },
};

const feature = (properties: Record<string, unknown>) => ({ properties });
const CHICAGO = feature({
  type: "house",
  countrycode: "US",
  housenumber: "3000",
  street: "North Clark Street",
  city: "Chicago",
  state: "Illinois",
  postcode: "60657",
});

afterEach(() => vi.unstubAllGlobals());

describe("address suggestions", () => {
  it("keeps US addresses with a street, city and state, once each", () => {
    const body = {
      features: [
        CHICAGO,
        CHICAGO,
        feature({ ...CHICAGO.properties, countrycode: "CA" }),
        feature({ ...CHICAGO.properties, state: "Atlantis" }),
        feature({ ...CHICAGO.properties, city: undefined }),
      ],
    };
    expect(toSuggestions("3000 N Clark", body)).toEqual([
      {
        address: "3000 North Clark Street",
        city: "Chicago",
        state: "IL",
        postalCode: "60657",
      },
    ]);
  });

  it("matches a street from its first letters and adds the typed number", () => {
    const street = (postcode: string) =>
      feature({
        type: "street",
        countrycode: "US",
        name: "Auburn Avenue Northeast",
        city: "Atlanta",
        state: "Georgia",
        postcode,
      });
    // One ZIP known: keep it.
    expect(
      toSuggestions("230 Aub", null, { features: [street("30303")] }),
    ).toEqual([
      {
        address: "230 Auburn Avenue Northeast",
        city: "Atlanta",
        state: "GA",
        postalCode: "30303",
      },
    ]);
    // The street crosses two ZIP codes: leave the ZIP for the person.
    expect(
      toSuggestions("230 Aub", null, {
        features: [street("30303"), street("30312")],
      }),
    ).toEqual([
      {
        address: "230 Auburn Avenue Northeast",
        city: "Atlanta",
        state: "GA",
        postalCode: "",
      },
    ]);
    // No number typed yet: offer the street on its own.
    expect(
      toSuggestions("Aub", null, { features: [street("30303")] })[0]?.address,
    ).toBe("Auburn Avenue Northeast");
  });

  it("puts a building the map knows first and drops other numbers", () => {
    const other = feature({ ...CHICAGO.properties, housenumber: "3001" });
    const street = feature({
      type: "street",
      countrycode: "US",
      name: "North Clark Street",
      city: "Chicago",
      state: "Illinois",
      postcode: "60614",
    });
    expect(
      toSuggestions(
        "3000 N Clark",
        { features: [other, CHICAGO] },
        { features: [street] },
      ),
    ).toEqual([
      {
        address: "3000 North Clark Street",
        city: "Chicago",
        state: "IL",
        postalCode: "60657",
      },
    ]);
  });

  it("reads the Census Bureau's matches as people write them", () => {
    const body = {
      result: {
        addressMatches: [
          {
            matchedAddress: "230 AUBURN AVE NE, ATLANTA, GA, 30303",
            addressComponents: { city: "ATLANTA", state: "GA", zip: "30303" },
          },
          { matchedAddress: "1 NOWHERE", addressComponents: {} },
        ],
      },
    };
    expect(fromCensus(body)).toEqual([
      {
        address: "230 Auburn Ave NE",
        city: "Atlanta",
        state: "GA",
        postalCode: "30303",
      },
    ]);
    expect(fromCensus(null)).toEqual([]);
  });

  it("copes with an answer that is not what we expect", () => {
    expect(toSuggestions("x", null)).toEqual([]);
    expect(toSuggestions("x", { features: "no" })).toEqual([]);
  });

  it("does not ask the service until a few letters are typed", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const res = await app.request("/address-suggest?q=30", {}, env);
    expect(res.headers.get("cache-control")).toContain("private");
    expect(await res.json()).toEqual({ suggestions: [] });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("answers with suggestions, and with none when the service is down", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ features: [CHICAGO] })),
    );
    const ok = await app.request(
      "/address-suggest?q=3000%20N%20Clark",
      {},
      env,
    );
    expect(
      ((await ok.json()) as { suggestions: unknown[] }).suggestions,
    ).toHaveLength(1);

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("down");
      }),
    );
    const down = await app.request(
      "/address-suggest?q=3000%20N%20Clark",
      {},
      env,
    );
    expect(down.status).toBe(200);
    expect(await down.json()).toEqual({ suggestions: [] });
  });
});
