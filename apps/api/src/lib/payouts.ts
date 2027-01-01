import type { PayoutAccount } from "@coverdit/shared";
import { and, asc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import Stripe from "stripe";
import { getDb } from "../db/client";
import { gifts, signups, wallItems, wallUnits } from "../db/schema";
import type { Env } from "../env";
import { logger } from "./logger";

// Paying a business. Each business has its own Stripe account (Stripe Connect,
// "Express"): it gives Stripe its bank details on Stripe's pages, never to us. A
// giver's money comes to Coverdit first. When the business hands a covered item
// over, what the giver paid for that one item is sent on to the business; the
// extra to help run Coverdit and the processing fee stay behind.

const stripeFor = (env: Env) =>
  new Stripe(env.STRIPE_SECRET_KEY, {
    httpClient: Stripe.createFetchHttpClient(),
  });

// Whether Stripe is set up at all. The switch an admin has is checked by callers.
export const stripeReady = (env: Env) =>
  /^[a-z]+_(test|live)_/.test(env.STRIPE_SECRET_KEY ?? "");

type Place = {
  id: string;
  stripeAccountId: string | null;
  stripePayoutsReady: boolean;
  stripeAccountResets: number;
};

// A name with all but each word's first letter hidden: "Rosa Diaz" is "R••• D•••".
const masked = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => `${[...word][0]}•••`)
    .join(" ");

// What may be shown of where the money goes. Stripe never gives us the whole
// number, and what it does give is cut down again here.
function bankOf(account: Stripe.Account): PayoutAccount["bank"] {
  const first = account.external_accounts?.data?.[0];
  if (!first?.last4) return null;
  if (first.object === "bank_account") {
    return {
      name: first.bank_name ?? null,
      last4: first.last4,
      holder: first.account_holder_name
        ? masked(first.account_holder_name)
        : null,
    };
  }
  return {
    name: first.brand ? `${first.brand} card` : "Card",
    last4: first.last4,
    holder: first.name ? masked(first.name) : null,
  };
}
async function placeOf(env: Env, wallId: string): Promise<Place | undefined> {
  const [place] = await getDb(env.DATABASE_URL)
    .select({
      id: signups.id,
      stripeAccountId: signups.stripeAccountId,
      stripePayoutsReady: signups.stripePayoutsReady,
      stripeAccountResets: signups.stripeAccountResets,
    })
    .from(signups)
    .where(eq(signups.id, wallId))
    .limit(1);
  return place;
}

// Where a business's payout account stands. Stripe is asked each time, so the
// answer is right the moment the business comes back from Stripe's pages. If
// Stripe cannot be reached, what was last known is used.
export async function payoutAccount(
  env: Env,
  wallId: string,
  on: boolean,
): Promise<Omit<PayoutAccount, "canDisconnect">> {
  if (!on || !stripeReady(env)) return { status: "not_available", bank: null };
  const place = await placeOf(env, wallId);
  if (!place?.stripeAccountId) return { status: "not_set_up", bank: null };
  let ready = place.stripePayoutsReady;
  let bank: PayoutAccount["bank"] = null;
  try {
    const account = await stripeFor(env).accounts.retrieve(
      place.stripeAccountId,
    );
    ready = Boolean(account.payouts_enabled && account.details_submitted);
    bank = bankOf(account);
    if (ready !== place.stripePayoutsReady) {
      await getDb(env.DATABASE_URL)
        .update(signups)
        .set({ stripePayoutsReady: ready })
        .where(eq(signups.id, wallId));
    }
  } catch (err) {
    logger.warn("payout_account_not_read", { wallId, reason: reasonOf(err) });
  }
  return { status: ready ? "ready" : "pending", bank };
}

// The address of Stripe's pages where the business gives or changes its details.
// The first call makes the business its Stripe account. Nothing about the
// business is sent: Stripe asks for everything itself.
export async function payoutLink(
  env: Env,
  wallId: string,
  site: string,
): Promise<string | null> {
  const place = await placeOf(env, wallId);
  if (!place) return null;
  const stripe = stripeFor(env);
  let accountId = place.stripeAccountId;
  if (!accountId) {
    const account = await stripe.accounts.create(
      {
        type: "express",
        country: "US",
        capabilities: { transfers: { requested: true } },
        metadata: { signupId: wallId },
      },
      // Two taps at once make one account, not two.
      {
        idempotencyKey: place.stripeAccountResets
          ? `payout-account-${wallId}-${place.stripeAccountResets}`
          : `payout-account-${wallId}`,
      },
    );
    accountId = account.id;
    await getDb(env.DATABASE_URL)
      .update(signups)
      .set({ stripeAccountId: accountId })
      .where(and(eq(signups.id, wallId), isNull(signups.stripeAccountId)));
  }
  const link = await stripe.accountLinks.create({
    account: accountId,
    type: "account_onboarding",
    refresh_url: `${site}/manage?payouts=again`,
    return_url: `${site}/manage?payouts=done`,
  });
  return link.url;
}

// Disconnects a business's payout account. Anything it is owed for items already
// handed over is sent to that account first. After this Coverdit no longer
// knows the account; whatever is already in it still reaches the bank, because
// that is between Stripe and the business. Items handed over later wait with
// Coverdit and are paid when a new account is connected.
export async function disconnectPayoutAccount(
  env: Env,
  wallId: string,
): Promise<boolean> {
  const place = await placeOf(env, wallId);
  if (!place?.stripeAccountId) return false;
  await payOut(env, wallId, true);
  await getDb(env.DATABASE_URL)
    .update(signups)
    .set({
      stripeAccountId: null,
      stripePayoutsReady: false,
      stripeAccountResets: sql`${signups.stripeAccountResets} + 1`,
    })
    .where(
      and(
        eq(signups.id, wallId),
        eq(signups.stripeAccountId, place.stripeAccountId),
      ),
    );
  logger.info("payout_account_disconnected", { wallId });
  return true;
}

// Pays the business for every covered item it has handed over and not yet been
// paid for. Called after each hand-over and whenever the Money screen is opened,
// so one that failed, or was handed over before the account was ready, is tried
// again. It never throws: a hand-over must not fail because of money.
export async function payOut(env: Env, wallId: string, on: boolean) {
  if (!on || !stripeReady(env)) return;
  try {
    const place = await placeOf(env, wallId);
    if (!place?.stripeAccountId || !place.stripePayoutsReady) return;
    const db = getDb(env.DATABASE_URL);
    const owed = await db
      .select({
        id: wallUnits.id,
        giftId: gifts.id,
        // What the giver paid for one, which may not be today's price.
        // One an admin covered from gifts of money carries its own amount.
        cents: sql<number>`coalesce(${wallUnits.payCents}, ${gifts.giftCents} / ${gifts.quantity})::int`,
        pooled: sql<boolean>`${wallUnits.payCents} is not null`,
        chargeId: gifts.stripeChargeId,
        intentId: gifts.stripePaymentIntentId,
      })
      .from(wallUnits)
      .innerJoin(wallItems, eq(wallItems.id, wallUnits.itemId))
      .innerJoin(gifts, eq(gifts.id, wallUnits.giftId))
      .where(
        and(
          eq(wallItems.signupId, wallId),
          eq(wallUnits.status, "redeemed"),
          isNotNull(wallUnits.giftId),
          isNull(wallUnits.transferId),
          eq(gifts.status, "paid"),
        ),
      )
      .orderBy(asc(wallUnits.redeemedAt))
      .limit(25);
    const stripe = stripeFor(env);
    for (const unit of owed) {
      if (unit.cents <= 0) continue;
      // Money an admin applied may come from more than one gift, so it is sent
      // from Coverdit's balance, not drawn from one giver's payment.
      let chargeId = unit.pooled ? null : unit.chargeId;
      if (!unit.pooled && !chargeId && unit.intentId) {
        const intent = await stripe.paymentIntents.retrieve(unit.intentId);
        chargeId =
          typeof intent.latest_charge === "string"
            ? intent.latest_charge
            : (intent.latest_charge?.id ?? null);
        if (chargeId) {
          await db
            .update(gifts)
            .set({ stripeChargeId: chargeId })
            .where(eq(gifts.id, unit.giftId));
        }
      }
      const transfer = await stripe.transfers.create(
        {
          amount: unit.cents,
          currency: "usd",
          destination: place.stripeAccountId,
          transfer_group: `gift-${unit.giftId}`,
          // Drawn from the giver's own payment, so it does not wait for that
          // money to clear into Coverdit's balance first.
          ...(chargeId ? { source_transaction: chargeId } : {}),
          metadata: { unitId: unit.id },
        },
        // Whatever happens, one item is paid for once.
        { idempotencyKey: `payout-unit-${unit.id}` },
      );
      await db
        .update(wallUnits)
        .set({
          transferId: transfer.id,
          transferCents: unit.cents,
          transferredAt: new Date(),
        })
        .where(and(eq(wallUnits.id, unit.id), isNull(wallUnits.transferId)));
    }
  } catch (err) {
    // Left owed, and tried again next time.
    logger.warn("payout_not_sent", { wallId, reason: reasonOf(err) });
  }
}

// Stripe's short name for what went wrong, never its message, which can carry
// details of an account.
const reasonOf = (err: unknown) =>
  (err as { code?: string; type?: string })?.code ??
  (err as { type?: string })?.type ??
  "unknown";
