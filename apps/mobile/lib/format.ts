import type { Gift } from "@coverdit/shared";

export const usd = (cents: number) => `$${(cents / 100).toFixed(2)}`;
// One gift in a line, as the giver's history shows it.
export const giftLine = (gift: Gift) =>
  gift.itemName
    ? `${gift.quantity} × ${gift.itemName}, ${usd(gift.giftCents)}`
    : gift.area
      ? `${usd(gift.giftCents)}, for someone in ${gift.area}`
      : usd(gift.giftCents);
// "$25" for a round amount, "$12.50" otherwise.
export const usdShort = (cents: number) =>
  cents % 100 ? usd(cents) : `$${cents / 100}`;

// What someone typed, in cents. Null when it is not a plain dollar amount.
export function centsFromText(text: string): number | null {
  const match = /^\$?\s*(\d{1,6})(?:\.(\d{0,2}))?$/.exec(text.trim());
  if (!match) return null;
  return Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
}
