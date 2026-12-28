import {
  CreateGiftRequestSchema,
  type CreateGiftResponse,
  type Gift,
  type GiftsResponse,
  giftTotals,
} from "@coverdit/shared";
import { and, desc, eq, ne } from "drizzle-orm";
import { Hono } from "hono";
import Stripe from "stripe";
import { getDb } from "../db/client";
import { gifts } from "../db/schema";
import type { Env } from "../env";
import { logger } from "../lib/logger";
import { type UserEnv, requireUser } from "../lib/userAuth";
import { readAppSettings } from "./appConfig";

export const giftRoutes = new Hono<UserEnv>();

// A test publishable key with a live secret key (or the reverse) fails on the phone
// with a confusing message, so treat it as not set up.
function paymentsConfigured(env: Env): boolean {
  const mode = (key?: string) => /^[a-z]+_(test|live)_/.exec(key ?? "")?.[1];
  const secret = mode(env.STRIPE_SECRET_KEY);
  return Boolean(secret) && secret === mode(env.STRIPE_PUBLISHABLE_KEY);
}

// Starts a gift: checks the amount, works out the total and asks Stripe to expect it.
// Signing in is required, which gives the person a receipt and keeps strangers from
// using this address to try out stolen card numbers.
giftRoutes.post("/", requireUser, async (c) => {
  const parsed = CreateGiftRequestSchema.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
  const { requestId, giftCents, tipPercent } = parsed.data;

  const { payments } = await readAppSettings(c.env.DATABASE_URL);
  if (!payments.enabled || !paymentsConfigured(c.env)) {
    return c.json({ error: "payments_off" }, 503);
  }
  if (
    giftCents < payments.minCents ||
    giftCents > payments.maxCents ||
    !payments.tipPercents.includes(tipPercent)
  ) {
    return c.json(
      {
        error: "amount_not_allowed",
        minCents: payments.minCents,
        maxCents: payments.maxCents,
      },
      422,
    );
  }
  const totals = giftTotals(giftCents, tipPercent);

  const db = getDb(c.env.DATABASE_URL);
  await db
    .insert(gifts)
    .values({
      requestId,
      userId: c.var.user.id,
      giftCents: totals.giftCents,
      tipCents: totals.tipCents,
    })
    .onConflictDoNothing();
  const [gift] = await db
    .select()
    .from(gifts)
    .where(eq(gifts.requestId, requestId))
    .limit(1);
  if (
    !gift ||
    gift.userId !== c.var.user.id ||
    gift.giftCents !== totals.giftCents ||
    gift.tipCents !== totals.tipCents ||
    gift.status !== "pending"
  ) {
    return c.json({ error: "request_id_used" }, 409);
  }

  const stripe = new Stripe(c.env.STRIPE_SECRET_KEY, {
    httpClient: Stripe.createFetchHttpClient(),
  });
  // Apple Pay and Google Pay are both "card" to Stripe. The idempotency key makes a
  // retry return the same payment instead of starting a second one.
  const intent = await stripe.paymentIntents.create(
    {
      amount: totals.totalCents,
      currency: "usd",
      payment_method_types: ["card"],
      receipt_email: c.var.user.email,
      description: "Coverdit gift",
      metadata: {
        giftId: gift.id,
        giftCents: String(totals.giftCents),
        tipCents: String(totals.tipCents),
      },
    },
    { idempotencyKey: `gift-${gift.id}` },
  );
  if (!intent.client_secret) throw new Error("payment_intent_without_secret");
  await db
    .update(gifts)
    .set({ stripePaymentIntentId: intent.id })
    .where(eq(gifts.id, gift.id));

  const body: CreateGiftResponse = {
    giftId: gift.id,
    clientSecret: intent.client_secret,
    ...totals,
  };
  return c.json(body, 201);
});

// The person's own gifts. One that was started and never paid is left out.
giftRoutes.get("/", requireUser, async (c) => {
  const rows = await getDb(c.env.DATABASE_URL)
    .select()
    .from(gifts)
    .where(and(eq(gifts.userId, c.var.user.id), ne(gifts.status, "pending")))
    .orderBy(desc(gifts.createdAt))
    .limit(100);
  const body: GiftsResponse = {
    gifts: rows.map((row) => ({
      id: row.id,
      giftCents: row.giftCents,
      tipCents: row.tipCents,
      status: row.status as Gift["status"],
      createdAt: row.createdAt.toISOString(),
    })),
  };
  return c.json(body);
});

// Called by the Stripe webhook, which is the only thing that marks a gift paid. The
// phone saying "it worked" is never enough.
export async function markGiftPaid(env: Env, intent: Stripe.PaymentIntent) {
  const giftId = intent.metadata.giftId;
  if (!giftId) return;
  const updated = await getDb(env.DATABASE_URL)
    .update(gifts)
    .set({
      status: "paid",
      paidAt: new Date(),
      stripePaymentIntentId: intent.id,
    })
    .where(and(eq(gifts.id, giftId), eq(gifts.status, "pending")))
    .returning({ id: gifts.id });
  if (updated.length === 0) logger.warn("gift_not_pending", { giftId });
}

export async function markGiftRefunded(env: Env, charge: Stripe.Charge) {
  // A partial refund also sends this event; only a full one changes the gift.
  if (!charge.refunded || typeof charge.payment_intent !== "string") return;
  await getDb(env.DATABASE_URL)
    .update(gifts)
    .set({ status: "refunded" })
    .where(eq(gifts.stripePaymentIntentId, charge.payment_intent));
}
