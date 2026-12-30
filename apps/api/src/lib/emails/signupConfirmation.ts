import type { Email } from "../email";
import { layout, safe, strong } from "./layout";

// What a business gets after signing up. Everything a stranger typed is escaped.
export function signupConfirmation(details: {
  to: string;
  contactName: string;
  organizationName: string;
  contactEmail: string;
}): Email {
  const name = details.contactName.trim().split(/\s+/)[0] || "there";
  const business = details.organizationName.trim();
  const steps = [
    "Someone from Coverdit looks at every sign-up. Once yours is approved, we write to this address with how to sign in.",
    "Once approved, your place is on the partner map and you can open your wall.",
    "Add what you offer from your phone: one item or many, with a photo so people can see it without reading.",
  ];
  const help = details.contactEmail
    ? `Questions? Write to ${details.contactEmail}.`
    : "";
  const smallPrint =
    "Coverdit is run by a nonprofit. You are getting this because this address was used to sign up a business at coverdit.org. If that was not you, you can ignore this email.";

  const text = [
    `Hello ${name},`,
    "",
    `Thank you for signing up ${business} with Coverdit.`,
    "",
    "What happens next:",
    ...steps.map((step, i) => `${i + 1}. ${step}`),
    "",
    "Questions business owners ask: https://coverdit.org/faq#businesses",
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
      preview: `We have your sign-up for ${business}. Here is what happens next.`,
      heading: `You are signed up, ${name}.`,
      intro: `Thank you for signing up ${strong(business)}. Neighbors will be able to pay ahead for what you offer, and the people who need it will know it is waiting.`,
      boxTitle: "What happens next",
      steps,
      button: {
        href: "https://coverdit.org/faq#businesses",
        label: "Questions business owners ask",
      },
      help,
      smallPrint,
    }),
    text,
  };
}
