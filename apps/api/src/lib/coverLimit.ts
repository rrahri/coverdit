import { dayStartIn } from "@coverdit/shared";
import { and, eq, gte, inArray, ne, or, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { gifts } from "../db/schema";

// How many of each item givers have covered so far today, on the business's own
// clock. A gift that is paid counts. So does one a giver has started and not yet
// paid, for a short while, so two people cannot both be sold the last place. A
// refunded gift gives its place back. `except` leaves out one attempt's own gift,
// so trying again is not counted against itself.
export async function coveredToday(
  databaseUrl: string,
  itemIds: string[],
  timeZone: string,
  holdMinutes: number,
  except?: string,
): Promise<Map<string, number>> {
  if (itemIds.length === 0) return new Map();
  const now = new Date();
  const dayStart = dayStartIn(timeZone, now);
  const holdStart = new Date(
    Math.max(dayStart.getTime(), now.getTime() - holdMinutes * 60_000),
  );
  const rows = await getDb(databaseUrl)
    .select({
      itemId: gifts.itemId,
      covered: sql<number>`coalesce(sum(${gifts.quantity}), 0)::int`,
    })
    .from(gifts)
    .where(
      and(
        inArray(gifts.itemId, itemIds),
        except ? ne(gifts.requestId, except) : undefined,
        or(
          and(eq(gifts.status, "paid"), gte(gifts.paidAt, dayStart)),
          and(eq(gifts.status, "pending"), gte(gifts.createdAt, holdStart)),
        ),
      ),
    )
    .groupBy(gifts.itemId);
  return new Map(rows.map((row) => [row.itemId as string, row.covered]));
}

// What is left of a limit today; null when there is no limit.
export const coverLeft = (limit: number | null, covered: number) =>
  limit === null ? null : Math.max(0, limit - covered);
