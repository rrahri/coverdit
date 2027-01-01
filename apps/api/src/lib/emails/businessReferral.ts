import { INVITE_POINTS } from "@coverdit/shared";
import type { Email } from "../email";
import { layout, safe, strong } from "./layout";

// The one email a business gets when a customer of its own asked, in the app
// or on the website, for it to be on Coverdit, and someone at the business gave
// an address to send the link to. It is short on purpose: an owner has no time
// to read. It says who sent it and from where, and carries a link that stops
// any more. Everything typed in is escaped, here or by the layout.
export function businessReferral(details: {
  to: string;
  organizationName: string;
  link: string;
  headline: string;
  mission: string;
  postalAddress: string;
  unsubscribeUrl: string;
  contactEmail: string;
}): Email {
  const business = details.organizationName.trim() || "your business";
  const opening = `A customer asked us to invite ${business} to Coverdit.`;
  const help = details.contactEmail
    ? `Questions? Write to ${details.contactEmail}.`
    : "";
  const smallPrint =
    "You are getting this once, because someone gave this address to be sent the link. If that was a mistake, use the link below and we will not write again.";
  const label = "Sign up in about 5 minutes";
  return {
    to: details.to,
    subject: `A customer asked for ${business} on Coverdit`,
    html: layout({
      preview: opening,
      heading: details.headline,
      intro: `A customer asked us to invite ${strong(business)} to Coverdit. ${safe(details.mission)}`,
      boxTitle: "How it works",
      steps: [...INVITE_POINTS],
      button: { href: details.link, label },
      help,
      smallPrint,
      footer: {
        address: `Coverdit, ${details.postalAddress}`,
        unsubscribe: details.unsubscribeUrl,
      },
    }),
    text: [
      opening,
      "",
      details.mission,
      "",
      "How it works:",
      ...INVITE_POINTS.map((point, i) => `${i + 1}. ${point}`),
      "",
      `${label}: ${details.link}`,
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
