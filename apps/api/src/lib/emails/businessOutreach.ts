import type { Email } from "../email";
import { layout, safe, strong } from "./layout";

// An invitation to a business that is not a partner yet. Two flavors: one that
// has never signed up ("not_started") and one that has and is waiting ("applied").
// Nobody asked for this email, so it always says who sent it and from where, and
// carries a link that stops any more. `givers` is how many neighbors asked for
// this business in the app; it is stated only when it is a real count above zero. Everything typed in is escaped by the
// layout.
export function businessOutreach(details: {
  to: string;
  flavor: "not_started" | "applied";
  organizationName: string;
  contactName: string;
  items: string;
  givers: number;
  mission: string;
  postalAddress: string;
  unsubscribeUrl: string;
  contactEmail: string;
}): Email {
  const business = details.organizationName.trim() || "your business";
  const items = details.items.trim();
  const applied = details.flavor === "applied";
  const hello = details.contactName.trim()
    ? `Hello ${details.contactName.trim()},`
    : "Hello,";
  const who =
    details.givers > 1
      ? `${details.givers} givers want`
      : details.givers === 1
        ? "1 giver wants"
        : "Neighbors want";
  const what = items || "what you offer";
  const want = `${who} to cover ${what} at ${business}.`;
  const opening = applied
    ? `${want} You have signed up, and a few steps are left before they can.`
    : `${want} Coverdit is how they would do it.`;
  const steps = applied
    ? [
        "Open your business page and add what you offer, with your normal price.",
        "Say when people can pick things up.",
        "We approve your business, and neighbors can start covering.",
      ]
    : [
        "Sign up in a few minutes. It is free.",
        "Add what you offer, at your normal price, and when people can pick it up.",
        "A neighbor pays for it. Someone who needs it picks it up, and you are paid.",
      ];
  const link = applied
    ? "https://coverdit.org/manage"
    : "https://coverdit.org/signup";
  const label = applied ? "Finish setting up" : "Join Coverdit";
  const help = details.contactEmail
    ? `Questions? Write to ${details.contactEmail}.`
    : "";
  const smallPrint = `You are getting this because Coverdit would like ${business} as a partner. If that is not for you, use the link below and we will not write again.`;

  return {
    to: details.to,
    subject: applied
      ? `${business}: a few steps left on Coverdit`
      : `${who} to cover something at ${business}`,
    html: layout({
      preview: opening,
      heading: applied
        ? "You are nearly there."
        : "Your neighbors want to help.",
      intro: `${safe(hello)} ${who} to cover ${items ? strong(items) : "what you offer"} at ${strong(business)}. ${safe(details.mission)}`,
      boxTitle: applied ? "What is left" : "How it works",
      steps,
      button: { href: link, label },
      help,
      smallPrint,
      footer: {
        address: `Coverdit, ${details.postalAddress}`,
        unsubscribe: details.unsubscribeUrl,
      },
    }),
    text: [
      hello,
      "",
      opening,
      "",
      details.mission,
      "",
      applied ? "What is left:" : "How it works:",
      ...steps.map((step, i) => `${i + 1}. ${step}`),
      "",
      `${label}: ${link}`,
      "",
      help,
      "",
      smallPrint,
      `Coverdit, ${details.postalAddress}`,
      `Stop emails like this: ${details.unsubscribeUrl}`,
    ]
      .join("\n")
      .trim(),
  };
}
