import type { Email } from "../email";
import { layout, strong } from "./layout";

// Sent when a business that already has a sign-in is approved. Everything a
// stranger typed is escaped by the layout.
export function businessApproved(details: {
  to: string;
  organizationName: string;
  contactEmail: string;
}): Email {
  const business = details.organizationName.trim() || "Your business";
  const link = "https://coverdit.org/manage";
  const steps = [
    "Your place is on the partner map, and your wall is open to the public.",
    "Check what you offer and when people can pick up.",
    "When someone shows a code at the counter, scan it or type it in to hand the item over.",
  ];
  const help = details.contactEmail
    ? `Questions? Write to ${details.contactEmail}.`
    : "";
  const smallPrint =
    "Coverdit is run by a nonprofit. You are getting this because this address was used to sign up a business at coverdit.org.";
  return {
    to: details.to,
    subject: `${business} is approved on Coverdit`,
    html: layout({
      preview: `${business} is approved and is now on the Coverdit partner map.`,
      heading: "You are approved.",
      intro: `${strong(business)} is approved and is now on the Coverdit partner map.`,
      boxTitle: "What this means",
      steps,
      button: { href: link, label: "Open your business" },
      help,
      smallPrint,
    }),
    text: [
      `${business} is approved and is now on the Coverdit partner map.`,
      "",
      ...steps.map((step, i) => `${i + 1}. ${step}`),
      "",
      `Open your business: ${link}`,
      "",
      help,
      "",
      smallPrint,
    ]
      .join("\n")
      .trim(),
  };
}
