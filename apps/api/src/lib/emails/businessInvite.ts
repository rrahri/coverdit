import type { Email } from "../email";
import { layout, strong } from "./layout";

// Sent to the person who will run a business's wall: a one-time code that lets them
// set up their sign-in. `approved` is true when it goes out because the sign-up was
// just approved. Everything a stranger typed is escaped by the layout.
export function businessInvite(details: {
  to: string;
  organizationName: string;
  code: string;
  days: number;
  approved: boolean;
  contactEmail: string;
}): Email {
  const business = details.organizationName.trim() || "your business";
  // Read out in two halves, like a phone number.
  const code = `${details.code.slice(0, 4)}-${details.code.slice(4)}`;
  const link = `https://coverdit.org/invite?email=${encodeURIComponent(details.to)}&code=${details.code}`;
  const steps = [
    "Open the link below on the phone or tablet you will use at the counter.",
    "Choose a password. Your email and that password are your sign-in from then on.",
    'In the Coverdit app, open "Your business" to add what you offer and to hand items over.',
  ];
  const help = details.contactEmail
    ? `Questions? Write to ${details.contactEmail}.`
    : "";
  const smallPrint = `This code works once and for ${details.days} days. Coverdit is run by a nonprofit. If you were not expecting this, you can ignore this email.`;
  const heading = details.approved
    ? "You are approved."
    : "Your sign-in is ready.";
  const opening = details.approved
    ? `${business} is approved and is now on the Coverdit partner map.`
    : `You have been invited to run the wall for ${business} on Coverdit.`;

  return {
    to: details.to,
    subject: details.approved
      ? `${business} is approved on Coverdit`
      : `Set up your sign-in for ${business}`,
    html: layout({
      preview: `${opening} Set up your sign-in with this code.`,
      heading,
      intro: details.approved
        ? `${strong(business)} is approved and is now on the Coverdit partner map. Set up your sign-in to open your wall.`
        : `You have been invited to run the wall for ${strong(business)} on Coverdit. Set up your sign-in to get started.`,
      code: { label: "Your sign-in code", value: code },
      boxTitle: "How to get started",
      steps,
      button: { href: link, label: "Set up my sign-in" },
      help,
      smallPrint,
    }),
    text: [
      opening,
      "",
      `Your sign-in code: ${code}`,
      "",
      "How to get started:",
      ...steps.map((step, i) => `${i + 1}. ${step}`),
      "",
      `Set up your sign-in: ${link}`,
      "",
      help,
      "",
      smallPrint,
    ]
      .join("\n")
      .trim(),
  };
}
