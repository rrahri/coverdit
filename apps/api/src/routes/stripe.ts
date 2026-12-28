import { eq } from "drizzle-orm";
import type { Context } from "hono";
import Stripe from "stripe";
import { getDb } from "../db/client";
import { stripeEvents } from "../db/schema";
import type { Env } from "../env";
import { logger } from "../lib/logger";
import { markGiftPaid, markGiftRefunded } from "./gifts";

// Stripe retries failed deliveries. Each event id is recorded in stripe_events and handled once.
export async function stripeWebhook(c: Context<{ Bindings: Env }>) {
  const signature = c.req.header("stripe-signature");
  if (!signature) return c.json({ error: "missing_signature" }, 400);

  const stripe = new Stripe(c.env.STRIPE_SECRET_KEY, {
    httpClient: Stripe.createFetchHttpClient(),
  });

  const body = await c.req.text();
  let event: Stripe.Event;
  try {
    event = await stripe.webhooks.constructEventAsync(
      body,
      signature,
      c.env.STRIPE_WEBHOOK_SECRET,
      undefined,
      Stripe.createSubtleCryptoProvider(),
    );
  } catch {
    logger.warn("stripe_signature_invalid");
    return c.json({ error: "invalid_signature" }, 400);
  }

  // Claim the event before handling it. A retry of an event already claimed inserts nothing.
  const db = getDb(c.env.DATABASE_URL);
  const claimed = await db
    .insert(stripeEvents)
    .values({ id: event.id, type: event.type })
    .onConflictDoNothing()
    .returning({ id: stripeEvents.id });
  if (claimed.length === 0) {
    logger.info("stripe_event_duplicate", { type: event.type, id: event.id });
    return c.json({ received: true });
  }

  try {
    switch (event.type) {
      case "payment_intent.succeeded":
        await markGiftPaid(c.env, event.data.object);
        break;
      case "charge.refunded":
        await markGiftRefunded(c.env, event.data.object);
        break;
      case "checkout.session.completed":
        // TODO: mark the order or subscription as paid
        break;
      default:
        break;
    }
  } catch (err) {
    // Release the claim so Stripe's next retry is handled rather than skipped.
    await db.delete(stripeEvents).where(eq(stripeEvents.id, event.id));
    throw err;
  }

  logger.info("stripe_event_received", { type: event.type, id: event.id });
  return c.json({ received: true });
}
