import { giftThanks } from "@coverdit/shared";
import type { Email } from "../email";
import { layout, strong } from "./layout";

const usd = (cents: number) => `$${(cents / 100).toFixed(2)}`;

// Sent to a giver once Stripe has their money: what they covered, where, and what
// they paid. It carries nothing about the card, and never says who will pick the
// item up. Everything a stranger typed (the item and the business) is escaped by
// the layout.
export function giftReceipt(details: {
  to: string;
  giftId: string;
  itemName: string | null;
  quantity: number;
  businessName: string | null;
  giftCents: number;
  tipCents: number;
  feeCents: number;
  // For a gift not tied to a place: who gave, and the city they chose, if any.
  giverName?: string | null;
  area?: string | null;
  contactEmail: string;
}): Email {
  const total = details.giftCents + details.tipCents + details.feeCents;
  const item = details.itemName?.trim();
  const business = details.businessName?.trim();
  const what = item ? `${details.quantity} × ${item}` : "A gift to Coverdit";
  const rows = [
    { label: what, value: usd(details.giftCents) },
    ...(details.tipCents > 0
      ? [{ label: "Extra to help run Coverdit", value: usd(details.tipCents) }]
      : []),
    ...(details.feeCents > 0
      ? [{ label: "Processing fee", value: usd(details.feeCents) }]
      : []),
    { label: "Total paid", value: usd(total), total: true },
  ];
  const opening = item
    ? `You covered ${what}${business ? ` at ${business}` : ""}.`
    : `You gave ${usd(details.giftCents)} to Coverdit.`;
  const next = item
    ? "It is on the wall now, waiting for a neighbor to pick it up. We will let you know in the app when someone does."
    : giftThanks(null, details.area ?? null).replace(/^Thank you\. /, "");
  const first = item ? "" : details.giverName?.trim().split(/\s+/)[0];
  const heading = first ? `Thanks, ${first}.` : "Thank you.";
  const reference = `Reference ${details.giftId.slice(0, 8).toUpperCase()}`;
  const help = details.contactEmail
    ? `Something not right? Write to ${details.contactEmail}.`
    : "";
  const smallPrint = `${reference}. This is a record of your payment, not a tax receipt. You can see all your gifts in the Coverdit app under Account.`;

  return {
    to: details.to,
    subject: item
      ? `Your receipt: ${what}${business ? ` at ${business}` : ""}`
      : `Your receipt: ${usd(total)} to Coverdit`,
    html: layout({
      preview: `${opening} Total paid ${usd(total)}.`,
      heading,
      intro: item
        ? `You covered ${strong(what)}${business ? ` at ${strong(business)}` : ""}. ${next}`
        : `You gave ${strong(usd(details.giftCents))} to Coverdit. ${next}`,
      boxTitle: "What you paid",
      steps: [],
      rows,
      help,
      smallPrint,
    }),
    text: [
      heading,
      "",
      opening,
      next,
      "",
      "What you paid:",
      ...rows.map((row) => `${row.label}: ${row.value}`),
      "",
      help,
      "",
      smallPrint,
    ]
      .join("\n")
      .trim(),
  };
}
