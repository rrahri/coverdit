import type { Email } from "../email";

const safe = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (ch) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        ch
      ] as string,
  );

// Main Street colours, as in apps/web/public/styles.css. Email programs ignore
// style sheets, so every colour is written on the element it belongs to.
const NAVY = "#1f3359";
const GOLD = "#d9a441";
const TEAL = "#3d7a78";
const MIST = "#eef2f8";
const TEXT = "#4a556c";
const FONT =
  "'Libre Franklin', -apple-system, 'Segoe UI', Helvetica, Arial, sans-serif";

// The awning from the top of the website, as table cells.
const awning = Array.from(
  { length: 12 },
  (_, i) =>
    `<td height="14" style="background:${i % 2 ? MIST : TEAL};border-radius:0 0 8px 8px;font-size:0;line-height:0">&nbsp;</td>`,
).join("");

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
    "Someone from Coverdit looks at every sign-up. We will write to this address once yours is approved.",
    "Once approved, your place is on the partner map and you can open your wall.",
    "Add what you offer from your phone: one item or many, with a photo so people can see it without reading.",
  ];
  const help = details.contactEmail
    ? `Questions? Write to ${details.contactEmail}.`
    : "";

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
    "Coverdit is run by a nonprofit. You are getting this because this address was used to sign up a business at coverdit.org. If that was not you, you can ignore this email.",
  ]
    .join("\n")
    .trim();

  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>You are signed up</title></head>
<body style="margin:0;padding:0;background:${MIST};font-family:${FONT};color:${TEXT}">
<div style="display:none;max-height:0;overflow:hidden">We have your sign-up for ${safe(business)}. Here is what happens next.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${MIST}"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:14px;overflow:hidden">
<tr><td height="10" style="background:${NAVY};font-size:0;line-height:0">&nbsp;</td></tr>
<tr><td><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>${awning}</tr></table></td></tr>
<tr><td style="padding:28px 28px 8px">
<div style="font-family:${FONT};font-size:24px;font-weight:800;letter-spacing:-0.5px;color:${NAVY}">CoverdIt</div>
</td></tr>
<tr><td style="padding:8px 28px 0">
<h1 style="margin:0 0 12px;font-family:${FONT};font-size:28px;line-height:1.15;font-weight:800;letter-spacing:-0.5px;color:${NAVY}">You are signed up, ${safe(name)}.</h1>
<p style="margin:0 0 20px;font-size:17px;line-height:1.55;color:${TEXT}">Thank you for signing up <strong style="color:${NAVY}">${safe(business)}</strong>. Neighbors will be able to pay ahead for what you offer, and the people who need it will know it is waiting.</p>
</td></tr>
<tr><td style="padding:0 28px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${MIST};border-radius:12px"><tr><td style="padding:18px 20px">
<div style="font-size:13px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:${TEAL};margin-bottom:10px">What happens next</div>
${steps
  .map(
    (step, i) =>
      `<table role="presentation" cellpadding="0" cellspacing="0" style="margin-bottom:10px"><tr><td valign="top" width="34"><div style="width:26px;height:26px;border-radius:13px;background:${NAVY};color:#ffffff;font-size:14px;font-weight:700;line-height:26px;text-align:center">${i + 1}</div></td><td style="font-size:16px;line-height:1.5;color:${TEXT}">${safe(step)}</td></tr></table>`,
  )
  .join("")}
</td></tr></table>
</td></tr>
<tr><td align="center" style="padding:24px 28px 8px">
<a href="https://coverdit.org/faq#businesses" style="display:inline-block;background:${GOLD};color:${NAVY};font-family:${FONT};font-size:16px;font-weight:700;text-decoration:none;padding:14px 26px;border-radius:10px">Questions business owners ask</a>
</td></tr>
<tr><td style="padding:12px 28px 28px;font-size:14px;line-height:1.5;color:${TEXT}">
${help ? `<p style="margin:0 0 10px">${safe(help)}</p>` : ""}
<p style="margin:0;color:#7a8396">Coverdit is run by a nonprofit. You are getting this because this address was used to sign up a business at coverdit.org. If that was not you, you can ignore this email.</p>
</td></tr>
</table>
</td></tr></table>
</body></html>`;

  return {
    to: details.to,
    subject: `We have your sign-up for ${business}`,
    html,
    text,
  };
}
