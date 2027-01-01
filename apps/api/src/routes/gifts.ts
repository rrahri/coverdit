import {
  CreateGiftRequestSchema,
  type CreateGiftResponse,
  type Gift,
  type GiftsResponse,
  areaText,
  coverdIt,
  giftFee,
  giftTotals,
  shortName,
  thanksText,
} from "@coverdit/shared";
import { and, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { Hono } from "hono";
import Stripe from "stripe";
import { getDb } from "../db/client";
import {
  gifts,
  signups,
  thanks,
  users,
  wallItems,
  wallUnits,
} from "../db/schema";
import type { Env } from "../env";
import { emailBusiness } from "../lib/businessMail";
import { coverLeft, coveredToday } from "../lib/coverLimit";
import { sendEmail } from "../lib/email";
import { businessCovered } from "../lib/emails/businessNotice";
import { giftReceipt } from "../lib/emails/giftReceipt";
import { logger } from "../lib/logger";
import { pushToManagers } from "../lib/push";
import { type UserEnv, requireUser, seesTests } from "../lib/userAuth";
import { readAppSettings } from "./appConfig";
import { readSiteSettings } from "./siteSettings";
import { businessFor, isPublicBusiness, storedPickup } from "./wall";

// Details for a Stripe payment: only the ones that have a value, each cut to
// what Stripe allows.
const stripeDetails = (values: Record<string, string | null | undefined>) =>
  Object.fromEntries(
    Object.entries(values).flatMap(([key, value]) => {
      const text = value?.trim();
      return text ? [[key, text.slice(0, 500)]] : [];
    }),
  );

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
  const { requestId, giftCents, tipPercent, itemId } = parsed.data;
  const quantity = parsed.data.quantity ?? 1;

  const { payments } = await readAppSettings(c.env.DATABASE_URL);
  if (!payments.enabled || !paymentsConfigured(c.env)) {
    return c.json({ error: "payments_off" }, 503);
  }
  const db = getDb(c.env.DATABASE_URL);
  // A gift for items on a wall costs what the business asks, so the smallest-gift
  // limit does not apply. The largest still does.
  let item:
    | {
        id: string;
        name: string;
        priceCents: number;
        limit: number | null;
        pickup: unknown;
        businessId: string;
        business: string | null;
        city: string | null;
        state: string | null;
      }
    | undefined;
  if (itemId) {
    [item] = await db
      .select({
        id: wallItems.id,
        name: wallItems.name,
        priceCents: wallItems.priceCents,
        limit: wallItems.coverLimitPerDay,
        pickup: signups.pickup,
        businessId: signups.id,
        business: signups.organizationName,
        city: signups.city,
        state: signups.state,
      })
      .from(wallItems)
      .innerJoin(signups, eq(signups.id, wallItems.signupId))
      .where(
        and(
          eq(wallItems.id, itemId),
          eq(wallItems.active, true),
          isNull(wallItems.archivedAt),
          businessFor(await seesTests(c)),
        ),
      )
      .limit(1);
    if (!item || item.priceCents === 0) {
      return c.json({ error: "item_not_available" }, 404);
    }
    if (giftCents !== item.priceCents * quantity) {
      return c.json(
        { error: "price_changed", priceCents: item.priceCents },
        409,
      );
    }
    // The business takes only so many a day. A payment that has gone through is
    // always honoured; this is where one too many is turned away before it starts.
    const { wall } = await readAppSettings(c.env.DATABASE_URL);
    if (wall.coverLimitsEnabled && item.limit !== null) {
      const covered = await coveredToday(
        c.env.DATABASE_URL,
        [item.id],
        storedPickup(item.pickup)?.timeZone ?? "",
        wall.coverHoldMinutes,
        requestId,
      );
      const left = coverLeft(item.limit, covered.get(item.id) ?? 0) ?? 0;
      if (quantity > left) return c.json({ error: "cover_limit", left }, 409);
    }
  }
  // A gift with no item may be given to a city, and only one where an approved
  // business is. The spelling kept is the business's own.
  let area: { city: string; state: string } | null = null;
  if (parsed.data.area) {
    if (item) return c.json({ error: "invalid_request" }, 400);
    const asked = parsed.data.area;
    const [found] = payments.cityChoiceEnabled
      ? await db
          .select({ city: signups.city, state: signups.state })
          .from(signups)
          .where(
            and(
              isPublicBusiness,
              sql`lower(trim(${signups.city})) = ${asked.city.toLowerCase()}`,
              sql`lower(trim(${signups.state})) = ${asked.state.toLowerCase()}`,
            ),
          )
          .limit(1)
      : [];
    if (!found?.city || !found.state) {
      return c.json({ error: "city_not_available" }, 422);
    }
    area = { city: found.city.trim(), state: found.state.trim() };
  }
  if (
    (!item && giftCents < payments.minCents) ||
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
  const totals = giftTotals(
    giftCents,
    tipPercent,
    giftFee(payments, parsed.data.coverFee),
  );

  await db
    .insert(gifts)
    .values({
      requestId,
      userId: c.var.user.id,
      giftCents: totals.giftCents,
      tipCents: totals.tipCents,
      feeCents: totals.feeCents,
      itemId: item?.id ?? null,
      itemName: item?.name ?? null,
      quantity: item ? quantity : 1,
      city: area?.city ?? null,
      state: area?.state ?? null,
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
    gift.feeCents !== totals.feeCents ||
    gift.itemId !== (item?.id ?? null) ||
    gift.city !== (area?.city ?? null) ||
    gift.state !== (area?.state ?? null) ||
    gift.status !== "pending"
  ) {
    return c.json({ error: "request_id_used" }, 409);
  }

  const stripe = new Stripe(c.env.STRIPE_SECRET_KEY, {
    httpClient: Stripe.createFetchHttpClient(),
  });
  // Where the item's business is, as "City, ST".
  const place =
    item?.city && item.state
      ? areaText({ city: item.city, state: item.state })
      : null;
  // Apple Pay and Google Pay are both "card" to Stripe. The idempotency key makes a
  // retry return the same payment instead of starting a second one.
  const intent = await stripe.paymentIntents.create(
    {
      amount: totals.totalCents,
      currency: "usd",
      payment_method_types: ["card"],
      receipt_email: c.var.user.email,
      // For the books: the description says what the money is for, and it is
      // also what the giver's own Stripe receipt shows, so who gave stays out
      // of it and goes in the details below instead.
      description: (item
        ? `Coverdit gift: ${quantity} × ${item.name} at ${item.business ?? "a business"}${place ? `, ${place}` : ""}`
        : area
          ? `Coverdit gift: any amount, for ${areaText(area)}`
          : "Coverdit gift: any amount, anywhere"
      ).slice(0, 200),
      // Searchable in Stripe and included in its exports. A value Stripe will
      // not take (empty, or too long) is left out or cut.
      metadata: {
        giftId: gift.id,
        giftCents: String(totals.giftCents),
        tipCents: String(totals.tipCents),
        feeCents: String(totals.feeCents),
        giftFor: item ? "item" : area ? "city" : "anywhere",
        ...stripeDetails({
          business: item?.business,
          businessId: item?.businessId,
          item: item?.name,
          quantity: item ? String(quantity) : null,
          city: item ? place : area ? areaText(area) : null,
          giverName: c.var.user.name,
          giverEmail: c.var.user.email,
          giverId: c.var.user.id,
        }),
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
    area: area ? areaText(area) : null,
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
  // Thank-yous from whoever picked up what each gift covered.
  const said = rows.length
    ? await getDb(c.env.DATABASE_URL)
        .select({ giftId: wallUnits.giftId, message: thanks.message })
        .from(thanks)
        .innerJoin(wallUnits, eq(wallUnits.id, thanks.unitId))
        .where(
          and(
            eq(thanks.recipient, "giver"),
            inArray(
              wallUnits.giftId,
              rows.map((row) => row.id),
            ),
          ),
        )
        .orderBy(desc(thanks.createdAt))
    : [];
  const body: GiftsResponse = {
    gifts: rows.map((row) => ({
      id: row.id,
      giftCents: row.giftCents,
      tipCents: row.tipCents,
      feeCents: row.feeCents,
      status: row.status as Gift["status"],
      createdAt: row.createdAt.toISOString(),
      itemName: row.itemName,
      quantity: row.quantity,
      area:
        row.city && row.state
          ? areaText({ city: row.city, state: row.state })
          : null,
      thanks: said
        .filter((one) => one.giftId === row.id)
        .map((one) => thanksText(one.message))
        .filter((text): text is string => text !== null),
    })),
  };
  return c.json(body);
});

// Called by the Stripe webhook, which is the only thing that marks a gift paid. The
// phone saying "it worked" is never enough.
export async function markGiftPaid(env: Env, intent: Stripe.PaymentIntent) {
  const giftId = intent.metadata.giftId;
  if (!giftId) return;
  // One statement marks the gift paid and puts what it covered on the wall, so a
  // failure can never leave a paid gift with nothing to show for it.
  const result = await getDb(env.DATABASE_URL).execute(sql`
    with paid as (
      update gifts
      set status = 'paid', paid_at = now(), stripe_payment_intent_id = ${intent.id},
          stripe_charge_id = ${typeof intent.latest_charge === "string" ? intent.latest_charge : (intent.latest_charge?.id ?? null)}
      where id = ${giftId} and status = 'pending'
      returning id, item_id, quantity, user_id, item_name, gift_cents, tip_cents, fee_cents, city, state
    ), covered as (
      insert into wall_units (item_id, gift_id)
      select paid.item_id, paid.id
      from paid, generate_series(1, paid.quantity)
      where paid.item_id is not null
      returning 1
    )
    select
      (select count(*) from paid)::int as paid,
      (select item_id from paid) as item_id,
      (select quantity from paid) as quantity,
      (select user_id from paid) as user_id,
      (select item_name from paid) as item_name,
      (select gift_cents from paid) as gift_cents,
      (select tip_cents from paid) as tip_cents,
      (select fee_cents from paid) as fee_cents,
      (select city from paid) as city,
      (select state from paid) as state
  `);
  const [row] = result.rows as {
    paid: number;
    item_id: string | null;
    quantity: number | null;
    user_id: string | null;
    item_name: string | null;
    gift_cents: number | null;
    tip_cents: number | null;
    fee_cents: number | null;
    city: string | null;
    state: string | null;
  }[];
  if (!row?.paid) return logger.warn("gift_not_pending", { giftId });
  const db = getDb(env.DATABASE_URL);
  const [item] = row.item_id
    ? await db
        .select({
          name: wallItems.name,
          signupId: wallItems.signupId,
          businessName: signups.organizationName,
        })
        .from(wallItems)
        .innerJoin(signups, eq(signups.id, wallItems.signupId))
        .where(eq(wallItems.id, row.item_id))
        .limit(1)
    : [];
  // The giver's receipt. Sent here, where the gift turns paid exactly once, so a
  // repeat of Stripe's message never sends a second one. sendEmail never throws.
  const { payments } = await readAppSettings(env.DATABASE_URL);
  if (payments.receiptEmail && row.user_id) {
    const [giver] = await db
      .select({ email: users.email, name: users.name })
      .from(users)
      .where(eq(users.id, row.user_id))
      .limit(1);
    if (giver) {
      const site = await readSiteSettings(env.DATABASE_URL);
      await sendEmail(
        env,
        giftReceipt({
          to: giver.email,
          giftId,
          itemName: row.item_name ?? item?.name ?? null,
          quantity: row.quantity ?? 1,
          businessName: item?.businessName ?? null,
          giftCents: row.gift_cents ?? 0,
          tipCents: row.tip_cents ?? 0,
          feeCents: row.fee_cents ?? 0,
          giverName: giver.name,
          area:
            row.city && row.state
              ? areaText({ city: row.city, state: row.state })
              : null,
          contactEmail: site.contactEmail,
        }),
      );
    }
  }
  // Tell the business, so it knows something is waiting to be handed over,
  // and who covered it while Coverdit lets a business see that.
  if (!item) return;
  const { business, notifications } = await readAppSettings(env.DATABASE_URL);
  const [who] =
    business.giverDetailsShown && row.user_id
      ? await db
          .select({ name: users.name })
          .from(users)
          .where(eq(users.id, row.user_id))
          .limit(1)
      : [];
  await pushToManagers(env, "coveredToBusiness", item.signupId, {
    title: coverdIt(shortName(who?.name)),
    body: `${row.quantity ?? 1} × ${item.name} is now waiting on your wall.`,
    url: "/manage",
  });
  // The same by email, for a business without the app or with notifications off.
  if (notifications.coveredEmailToBusiness) {
    await emailBusiness(env, item.signupId, (to) =>
      businessCovered({
        ...to,
        itemName: item.name,
        quantity: row.quantity ?? 1,
        giver: shortName(who?.name),
      }),
    );
  }
}

export async function markGiftRefunded(env: Env, charge: Stripe.Charge) {
  // A partial refund also sends this event; only a full one changes the gift.
  if (!charge.refunded || typeof charge.payment_intent !== "string") return;
  const db = getDb(env.DATABASE_URL);
  const refunded = await db
    .update(gifts)
    .set({ status: "refunded" })
    .where(eq(gifts.stripePaymentIntentId, charge.payment_intent))
    .returning({ id: gifts.id });
  // What the gift covered comes off the wall, unless someone already holds or has it.
  for (const gift of refunded) {
    await db
      .update(wallUnits)
      .set({ status: "void" })
      .where(
        and(eq(wallUnits.giftId, gift.id), eq(wallUnits.status, "available")),
      );
  }
}
