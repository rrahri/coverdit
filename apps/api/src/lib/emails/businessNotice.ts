import type { Email } from "../email";
import { layout, strong } from "./layout";

type Row = { label: string; value: string };

// The emails a business gets as things happen on its wall: something was
// covered, something was claimed, a pickup time was chosen. They never say who
// claimed. Everything a stranger typed is escaped by the layout.
function notice(details: {
  to: string;
  subject: string;
  heading: string;
  opening: string;
  openingHtml: string;
  rows: Row[];
  steps: string[];
  contactEmail: string;
}): Email {
  const link = "https://coverdit.org/manage";
  const help = details.contactEmail
    ? `Questions? Write to ${details.contactEmail}.`
    : "";
  const smallPrint =
    "You are getting this because you run this business on Coverdit. Coverdit is run by a nonprofit.";
  return {
    to: details.to,
    subject: details.subject,
    html: layout({
      preview: details.opening,
      heading: details.heading,
      intro: details.openingHtml,
      boxTitle: "The details",
      rows: details.rows,
      steps: details.steps,
      button: { href: link, label: "Open your business" },
      help,
      smallPrint,
    }),
    text: [
      details.opening,
      "",
      ...details.rows.map((row) => `${row.label}: ${row.value}`),
      "",
      ...details.steps,
      "",
      `Open your business: ${link}`,
      ...(help ? ["", help] : []),
      "",
      smallPrint,
    ].join("\n"),
  };
}

const named = (name: string) => name.trim() || "your business";

// A giver paid for something at the business.
export function businessCovered(details: {
  to: string;
  organizationName: string;
  itemName: string;
  quantity: number;
  // First name and last initial, and only while a business may see it.
  giver: string | null;
  contactEmail: string;
}): Email {
  const business = named(details.organizationName);
  const who = details.giver ?? "A neighbor";
  const what = `${details.quantity} × ${details.itemName}`;
  return notice({
    ...details,
    subject: `${what} was covered at ${business}`,
    heading: "Something was covered.",
    opening: `${who} covered ${what} at ${business}. It is now waiting on your wall.`,
    openingHtml: `${strong(who)} covered ${strong(what)} at ${strong(business)}. It is now waiting on your wall.`,
    rows: [
      { label: "Item", value: details.itemName },
      { label: "How many", value: String(details.quantity) },
      { label: "Covered by", value: who },
    ],
    steps: [
      "Nothing to do yet. When someone claims it, we will tell you, and they will show a code at the counter.",
    ],
  });
}

// Someone claimed an item, or said when they will collect one they hold.
export function businessClaimed(details: {
  to: string;
  organizationName: string;
  itemName: string;
  // Times on the business's own clock, like "5:30 PM"; null when unknown.
  collectBy: string | null;
  pickupTime: string | null;
  // True when this is the later message that a time was chosen.
  timeChosen: boolean;
  // Set when the business confirms each pickup itself: how long until this
  // one confirms itself.
  confirmMinutes?: number | null;
  contactEmail: string;
}): Email {
  const business = named(details.organizationName);
  const rows: Row[] = [{ label: "Item", value: details.itemName }];
  if (details.pickupTime) {
    rows.push({
      label: "Planned pickup",
      value: `around ${details.pickupTime}`,
    });
  }
  if (details.collectBy) {
    rows.push({ label: "Held until", value: details.collectBy });
  }
  const opening = details.timeChosen
    ? `Someone holding ${details.itemName} at ${business} said when they plan to collect it${details.pickupTime ? `: around ${details.pickupTime}` : ""}.`
    : `Someone claimed ${details.itemName} at ${business} and is on their way.`;
  return notice({
    ...details,
    subject: details.timeChosen
      ? `Pickup${details.pickupTime ? ` around ${details.pickupTime}` : " time chosen"}: ${details.itemName}`
      : `Someone claimed ${details.itemName}`,
    heading: details.timeChosen
      ? "A pickup time was chosen."
      : "Someone claimed an item.",
    opening,
    openingHtml: details.timeChosen
      ? opening
      : `Someone claimed ${strong(details.itemName)} at ${strong(business)} and is on their way.`,
    rows,
    steps: [
      ...(details.confirmMinutes
        ? [
            `Open your business to confirm it, or to suggest another time or item. It confirms itself in ${details.confirmMinutes} minutes.`,
          ]
        : []),
      "They will show a code at the counter. Scan it or type it in to hand the item over.",
    ],
  });
}
