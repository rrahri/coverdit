import type { Email } from "../email";
import { layout } from "./layout";

// Sent when someone asks to choose a new password. The link works once and for a
// short time. It says nothing about the account beyond that it has a password.
export function passwordReset(details: {
  to: string;
  link: string;
  minutes: number;
  contactEmail: string;
}): Email {
  const lasts =
    details.minutes >= 120
      ? `${Math.round(details.minutes / 60)} hours`
      : `${details.minutes} minutes`;
  const steps = [
    "Open the link below.",
    "Choose a new password of at least 8 characters.",
    "You are signed in, and every other phone or browser is signed out.",
  ];
  const help = details.contactEmail
    ? `Questions? Write to ${details.contactEmail}.`
    : "";
  const smallPrint = `This link works once and for ${lasts}. If you did not ask for it, you can ignore this email: your password stays as it is.`;
  const opening =
    "Someone, we hope you, asked to choose a new password for your Coverdit account.";
  return {
    to: details.to,
    subject: "Choose a new Coverdit password",
    html: layout({
      preview: opening,
      heading: "Choose a new password",
      intro: opening,
      boxTitle: "What to do",
      steps,
      button: { href: details.link, label: "Choose a new password" },
      help,
      smallPrint,
    }),
    text: [
      opening,
      "",
      ...steps.map((step, i) => `${i + 1}. ${step}`),
      "",
      details.link,
      "",
      smallPrint,
      ...(help ? ["", help] : []),
    ].join("\n"),
  };
}
