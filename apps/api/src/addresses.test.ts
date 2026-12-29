import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./db/client", () => ({ getDb: () => ({}) }));
const { app } = await import("./index");
const { toSuggestions } = await import("./lib/addressSuggest");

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

  it("uses the number the person typed when the map has only the street", () => {
    const street = feature({
      type: "street",
      countrycode: "US",
      name: "Evergreen Terrace",
      city: "Norwalk",
      state: "Connecticut",
      postcode: "06854-1234",
    });
    expect(toSuggestions("742 Evergreen", { features: [street] })).toEqual([
      {
        address: "742 Evergreen Terrace",
        city: "Norwalk",
        state: "CT",
        postalCode: "06854",
      },
    ]);
    // No number typed and none on the map: not an address yet.
    expect(toSuggestions("Evergreen Terr", { features: [street] })).toEqual([]);
  });

  it("copes with an answer that is not what we expect", () => {
    expect(toSuggestions("x", null)).toEqual([]);
    expect(toSuggestions("x", { features: "no" })).toEqual([]);
  });

  it("does not ask the service until a few letters are typed", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const res = await app.request("/address-suggest?q=30", {}, env);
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
