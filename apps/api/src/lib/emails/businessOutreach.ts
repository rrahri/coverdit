import type { Email } from "../email";
import { layout, safe, strong } from "./layout";

// Fills the admin's opening line in for one business. `wrap` lets the HTML
// version make the two names bold; everything else is passed through `plain`.
function fill(
  template: string,
  values: { items: string; business: string },
  plain: (text: string) => string,
  wrap: (text: string) => string,
): string {
  return template
    .split(/(\{items\}|\{business\})/)
    .map((piece) =>
      piece === "{items}"
        ? wrap(values.items)
        : piece === "{business}"
          ? wrap(values.business)
          : plain(piece),
    )
    .join("");
}

// An invitation to a business that is not a partner yet. Two flavors: one that
// has never signed up ("not_started") and one that has and is waiting ("applied").
// Nobody asked for this email, so it always says who sent it and from where, and
// carries a link that stops any more. `givers` is how many neighbors asked for
// this business in the app; it is stated only when it is a real count above
// zero, and otherwise the email opens with the admin's own line (`opening`).
// Everything typed in is escaped, here or by the layout.
export function businessOutreach(details: {
  to: string;
  flavor: "not_started" | "applied";
  organizationName: string;
  contactName: string;
  items: string;
  givers: number;
  // How many invitations this address has had before this one, and the most it
  // may ever get. A later one says it is a reminder; the last says it is the last.
  sentBefore: number;
  maxEmails: number;
  opening: string;
  mission: string;
  postalAddress: string;
  // Where the business's own logo can be fetched, when an admin uploaded one.
  logoUrl: string | null;
  unsubscribeUrl: string;
  contactEmail: string;
}): Email {
  const business = details.organizationName.trim() || "your business";
  const items = details.items.trim();
  const applied = details.flavor === "applied";
  const hello = details.contactName.trim()
    ? `Hello ${details.contactName.trim()},`
    : "Hello,";
  const same = (text: string) => text;
  const template =
    details.givers > 1
      ? `${details.givers} givers want to cover {items} at {business}.`
      : details.givers === 1
        ? "1 giver wants to cover {items} at {business}."
        : details.opening;
  const named = { items: items || "what you offer", business };
  const want = fill(template, named, same, same);
  const wantHtml = fill(template, named, safe, strong);
  // The subject is the same line about "something", without its full stop.
  const subject = fill(template, { items: "something", business }, same, same)
    .trim()
    .replace(/[.!]+$/, "");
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
  const reminder = details.sentBefore > 0;
  const last = reminder && details.sentBefore + 1 >= details.maxEmails;
  const again = last
    ? "We wrote before, and this is the last time we will. "
    : reminder
      ? "We wrote a little while ago and wanted to ask once more. "
      : "";
  const smallPrint = `You are getting this because Coverdit would like ${business} as a partner. If that is not for you, use the link below and we will not write again.`;

  return {
    to: details.to,
    subject: `${reminder ? "A reminder: " : ""}${
      applied ? `${business}: a few steps left on Coverdit` : subject
    }`,
    html: layout({
      preview: again + opening,
      heading: applied
        ? "You are nearly there."
        : "Your community wants to help.",
      intro: `${safe(hello)} ${again}${wantHtml} ${safe(details.mission)}`,
      partner: details.logoUrl
        ? { logoUrl: details.logoUrl, name: business }
        : undefined,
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
      again + opening,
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
