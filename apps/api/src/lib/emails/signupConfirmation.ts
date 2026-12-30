import type { Email } from "../email";
import { layout, safe, strong } from "./layout";

// What a business gets after signing up. Everything a stranger typed is escaped.
// With `setup`, the business can start on its wall straight away: a one-time code
// and a link for someone with no sign-in yet, or just the link for someone who
// signed up while signed in.
export function signupConfirmation(details: {
  to: string;
  contactName: string;
  organizationName: string;
  contactEmail: string;
  setup?: { code: string; days: number } | "signed_in";
}): Email {
  const name = details.contactName.trim().split(/\s+/)[0] || "there";
  const business = details.organizationName.trim();
  const invited = typeof details.setup === "object" ? details.setup : null;
  // Read out in two halves, like a phone number.
  const code = invited
    ? `${invited.code.slice(0, 4)}-${invited.code.slice(4)}`
    : "";
  const link = invited
    ? `https://coverdit.org/invite?email=${encodeURIComponent(details.to)}&code=${invited.code}`
    : details.setup
      ? "https://coverdit.org/manage"
      : "https://coverdit.org/faq#businesses";
  const steps = invited
    ? [
        "Open the link below and choose a password. Your email and that password are your sign-in from then on.",
        "Add what you offer: one item or many, with a price and a photo so people can see it without reading.",
        "Say when people can pick up: any time you are open, certain days, or certain hours on each day.",
        "Someone from Coverdit looks at every sign-up. Nothing you add is public until yours is approved, and we write to you when it is.",
      ]
    : details.setup
      ? [
          'Open "Your business" in the Coverdit app, or the link below, and add what you offer: one item or many, with a price and a photo.',
          "Say when people can pick up: any time you are open, certain days, or certain hours on each day.",
          "Someone from Coverdit looks at every sign-up. Nothing you add is public until yours is approved, and we write to you when it is.",
        ]
      : [
          "Someone from Coverdit looks at every sign-up. Once yours is approved, we write to this address with how to sign in.",
          "Once approved, your place is on the partner map and you can open your wall.",
          "Add what you offer from your phone: one item or many, with a photo so people can see it without reading.",
        ];
  const label = invited
    ? "Set up my business"
    : details.setup
      ? "Open your business"
      : "Questions business owners ask";
  const boxTitle = details.setup ? "Get your wall ready" : "What happens next";
  const help = details.contactEmail
    ? `Questions? Write to ${details.contactEmail}.`
    : "";
  const smallPrint = `${invited ? `The code works once and for ${invited.days} days. ` : ""}Coverdit is run by a nonprofit. You are getting this because this address was used to sign up a business at coverdit.org. If that was not you, you can ignore this email.`;

  const text = [
    `Hello ${name},`,
    "",
    `Thank you for signing up ${business} with Coverdit.`,
    "",
    ...(invited ? [`Your sign-in code: ${code}`, ""] : []),
    `${boxTitle}:`,
    ...steps.map((step, i) => `${i + 1}. ${step}`),
    "",
    `${label}: ${link}`,
    ...(details.setup
      ? [
          "",
          "Questions business owners ask: https://coverdit.org/faq#businesses",
        ]
      : []),
    "",
    help,
    "",
    smallPrint,
  ]
    .join("\n")
    .trim();

  return {
    to: details.to,
    subject: `We have your sign-up for ${business}`,
    html: layout({
      preview: details.setup
        ? `We have your sign-up for ${business}. You can get your wall ready now.`
        : `We have your sign-up for ${business}. Here is what happens next.`,
      heading: `You are signed up, ${name}.`,
      intro: `Thank you for signing up ${strong(business)}. Neighbors will be able to pay ahead for what you offer, and the people who need it will know it is waiting.${details.setup ? " You can get your wall ready while we review your sign-up." : ""}`,
      ...(invited ? { code: { label: "Your sign-in code", value: code } } : {}),
      boxTitle,
      steps,
      button: { href: link, label },
      help,
      smallPrint,
    }),
    text,
  };
}
