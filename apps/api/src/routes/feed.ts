import {
  type FeedResponse,
  areaText,
  initialsOf,
  shortName,
} from "@coverdit/shared";
import { and, desc, eq, isNotNull, isNull, or, sql } from "drizzle-orm";
import { Hono } from "hono";
import { getDb } from "../db/client";
import { gifts, signups, users, wallItems } from "../db/schema";
import type { Env } from "../env";
import { avatarOf } from "../lib/avatar";
import { currentUser } from "../lib/userAuth";
import { readAppSettings } from "./appConfig";

// How many gifts the feed looks back over, and how many it shows at once.
const LOOKED_AT = 300;
const SHOWN = 50;

// The feed: who covered what, and where, newest first. It never shows an
// amount, an email, or who received anything. A giver is named, by first name
// and last initial, only when they chose that in their profile; everyone else
// is "a neighbor". An admin chooses whether anyone may see it or only people
// who are signed in.
export const feedRoutes = new Hono<{ Bindings: Env }>();

feedRoutes.get("/latest", async (c) => {
  const { wall } = await readAppSettings(c.env.DATABASE_URL);
  if (!wall.feedEnabled) return c.json({ error: "not_found" }, 404);
  if (wall.feedAudience === "signed_in" && !(await currentUser(c))) {
    return c.json({ error: "signed_out" }, 401);
  }
  const wanted = (c.req.query("area") ?? "").trim().toLowerCase();
  const handles = wall.handlesEnabled;
  const rows = await getDb(c.env.DATABASE_URL)
    .select({
      id: gifts.id,
      quantity: gifts.quantity,
      itemName: gifts.itemName,
      itemNow: wallItems.name,
      giftCity: gifts.city,
      giftState: gifts.state,
      placeId: signups.id,
      placeName: signups.organizationName,
      placeCity: signups.city,
      placeState: signups.state,
      at: sql<Date>`coalesce(${gifts.paidAt}, ${gifts.createdAt})`,
      name: users.name,
      handle: users.handle,
      shown: users.showInFeed,
      avatarKey: users.avatarKey,
      avatarType: users.avatarType,
    })
    .from(gifts)
    .leftJoin(users, eq(users.id, gifts.userId))
    .leftJoin(wallItems, eq(wallItems.id, gifts.itemId))
    .leftJoin(signups, eq(signups.id, wallItems.signupId))
    .where(
      and(
        eq(gifts.status, "paid"),
        or(
          // It covered an item at a business the public can see.
          and(
            isNotNull(signups.id),
            isNotNull(signups.approvedAt),
            isNull(signups.hiddenAt),
            eq(signups.isTest, false),
          ),
          // Or it was a gift of money, for a city or for anywhere.
          and(isNull(gifts.itemId), isNull(gifts.itemName)),
        ),
      ),
    )
    .orderBy(desc(sql`coalesce(${gifts.paidAt}, ${gifts.createdAt})`))
    .limit(LOOKED_AT);

  const entries = rows.map((row) => {
    const city = row.placeId ? row.placeCity : row.giftCity;
    const state = row.placeId ? row.placeState : row.giftState;
    // Their own public name when they chose one, else first name and initial.
    const name = row.shown
      ? (handles && row.handle) || shortName(row.name)
      : null;
    return {
      id: row.id,
      name,
      initials: name ? initialsOf(name) : null,
      // A picture goes only with a name the giver chose to show.
      avatar: name ? avatarOf(row.avatarKey, row.avatarType) : null,
      item: row.placeId
        ? `${row.quantity} × ${row.itemName ?? row.itemNow ?? "an item"}`
        : null,
      placeId: row.placeId,
      placeName: row.placeName,
      area: city && state ? areaText({ city, state }) : null,
      at: new Date(row.at).toISOString(),
    };
  });
  const body: FeedResponse = {
    areas: [
      ...new Set(entries.flatMap((one) => (one.area ? [one.area] : []))),
    ].sort((a, b) => a.localeCompare(b)),
    entries: entries
      .filter((one) => !wanted || one.area?.toLowerCase() === wanted)
      .slice(0, SHOWN),
  };
  return c.json(body);
});
