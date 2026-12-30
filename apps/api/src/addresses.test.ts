import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./db/client", () => ({ getDb: () => ({}) }));
const { app } = await import("./index");
const { toSuggestions, fromCensus, mergeSuggestions } = await import(
  "./lib/addressSuggest"
);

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

describe("putting suggestions together", () => {
  const at = (
    address: string,
    city: string,
    state: string,
    postalCode = "",
  ) => ({
    address,
    city,
    state,
    postalCode,
  });

  it("shows one place once, however its street is spelled", () => {
    expect(
      mergeSuggestions("3271 Main Street College", [
        at("3271 Main St", "College Park", "GA", "30337"),
        at("3271 College Street", "College Park", "GA", "30337"),
        at("3271 Main Street", "College Park", "GA", "30337"),
        at("3271 MAIN ST.", "College Park", "GA"),
      ]).map((s) => s.address),
    ).toEqual(["3271 Main St", "3271 College Street"]);
    expect(
      mergeSuggestions("350 fifth", [
        at("350 Fifth Avenue", "New York", "NY"),
        at("350 5th Ave", "New York", "NY", "10118"),
        at("350 5th Ave", "San Francisco", "CA", "94118"),
      ]),
    ).toEqual([
      // The ZIP comes from the repeat when the first copy had none.
      at("350 Fifth Avenue", "New York", "NY", "10118"),
      at("350 5th Ave", "San Francisco", "CA", "94118"),
    ]);
  });

  it("puts the typed city, state or ZIP first and otherwise keeps the order", () => {
    const sf = at("350 5th Ave", "San Francisco", "CA", "94118");
    const ny = at("350 5th Ave", "New York", "NY", "10118");
    const cities = (query: string) =>
      mergeSuggestions(query, [sf, ny]).map((s) => s.city);
    expect(cities("350 Fifth Avenue New York")).toEqual([
      "New York",
      "San Francisco",
    ]);
    expect(cities("350 5th ave, ny")).toEqual(["New York", "San Francisco"]);
    expect(cities("350 5th Ave 10118")).toEqual(["New York", "San Francisco"]);
    expect(cities("350 5th Ave")).toEqual(["San Francisco", "New York"]);
    // A building number that looks like a ZIP, and "or" that is not Oregon.
    const or = at("94118 Elm Or", "Salem", "OR", "97301");
    expect(mergeSuggestions("94118 Elm", [or, sf]).map((s) => s.state)).toEqual(
      ["OR", "CA"],
    );
    expect(mergeSuggestions("12 or", [sf, or]).map((s) => s.state)).toEqual([
      "CA",
      "OR",
    ]);
  });

  it("shows no more than five", () => {
    const many = Array.from({ length: 8 }, (_, i) =>
      at(`${i} Elm St`, "Macon", "GA"),
    );
    expect(mergeSuggestions("elm", many)).toHaveLength(5);
  });
});
