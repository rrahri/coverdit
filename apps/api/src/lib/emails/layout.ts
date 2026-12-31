export const safe = (text: string) =>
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
// The brand's logo, as a picture on the website. Its alt text stands in where an
// email program does not show pictures.
const WORDMARK = "https://coverdit.org/wordmark.png";
const FONT =
  "'Libre Franklin', -apple-system, 'Segoe UI', Helvetica, Arial, sans-serif";

// The awning from the top of the website, as table cells.
const awning = Array.from(
  { length: 12 },
  (_, i) =>
    `<td height="14" style="background:${i % 2 ? MIST : TEAL};border-radius:0 0 8px 8px;font-size:0;line-height:0">&nbsp;</td>`,
).join("");

// The frame every Coverdit email shares: the awning, a heading, an opening
// paragraph, a numbered list in a box, an optional highlighted code and button,
// and the small print. `intro` is HTML the caller has already made safe; every
// other piece is escaped here.
export function layout(parts: {
  preview: string;
  heading: string;
  intro: string;
  boxTitle: string;
  steps: string[];
  // Lines of a bill, drawn above any numbered steps: what, and how much.
  rows?: { label: string; value: string; total?: boolean }[];
  // For an email nobody asked for: who sent it, from where, and how to stop it.
  footer?: { address: string; unsubscribe: string };
  // Another business's logo, drawn before Coverdit's: "their logo x ours".
  partner?: { logoUrl: string; name: string };
  code?: { label: string; value: string };
  button?: { href: string; label: string };
  help: string;
  smallPrint: string;
}): string {
  const code = parts.code
    ? `<tr><td style="padding:0 28px 18px">
<div style="font-size:13px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:${TEAL};margin-bottom:8px">${safe(parts.code.label)}</div>
<div style="font-family:${FONT};font-size:32px;font-weight:800;letter-spacing:4px;color:${NAVY};background:${MIST};border-radius:12px;padding:14px 12px;text-align:center">${safe(parts.code.value)}</div>
</td></tr>`
    : "";
  const cell = (text: string, total: boolean | undefined, right: boolean) =>
    `<td${right ? ' align="right"' : ""} style="padding:${total ? "10px 0 0" : "0 0 8px"};font-size:16px;line-height:1.5;color:${total ? NAVY : TEXT};font-weight:${total ? 800 : 400}${total ? ";border-top:1px solid #cfd6e4" : ""}${right ? ";white-space:nowrap" : ""}">${safe(text)}</td>`;
  const rows = parts.rows
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${parts.rows
        .map(
          (row) =>
            `<tr>${cell(row.label, row.total, false)}${cell(row.value, row.total, true)}</tr>`,
        )
        .join("")}</table>`
    : "";
  const button = parts.button
    ? `<tr><td align="center" style="padding:24px 28px 8px">
<a href="${safe(parts.button.href)}" style="display:inline-block;background:${GOLD};color:${NAVY};font-family:${FONT};font-size:16px;font-weight:700;text-decoration:none;padding:14px 26px;border-radius:10px">${safe(parts.button.label)}</a>
</td></tr>`
    : "";
  // The other business's logo keeps its own shape inside a 48-pixel-high space.
  const partner = parts.partner
    ? `<td valign="middle"><img src="${safe(parts.partner.logoUrl)}" alt="${safe(parts.partner.name)}" height="48" style="display:block;border:0;height:48px;width:auto;max-width:170px;font-family:${FONT};font-size:16px;font-weight:700;color:${NAVY}"></td><td valign="middle" style="padding:0 14px;font-family:${FONT};font-size:20px;color:#7a8396">&times;</td>`
    : "";
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${safe(parts.heading)}</title></head>
<body style="margin:0;padding:0;background:${MIST};font-family:${FONT};color:${TEXT}">
<div style="display:none;max-height:0;overflow:hidden">${safe(parts.preview)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${MIST}"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:14px;overflow:hidden">
<tr><td height="10" style="background:${NAVY};font-size:0;line-height:0">&nbsp;</td></tr>
<tr><td><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>${awning}</tr></table></td></tr>
<tr><td style="padding:28px 28px 8px">
<table role="presentation" cellpadding="0" cellspacing="0"><tr>${partner}<td valign="middle"><img src="${WORDMARK}" alt="Coverdit" width="150" style="display:block;border:0;width:150px;height:auto;font-family:${FONT};font-size:24px;font-weight:800;color:${NAVY}"></td></tr></table>
</td></tr>
<tr><td style="padding:8px 28px 0">
<h1 style="margin:0 0 12px;font-family:${FONT};font-size:28px;line-height:1.15;font-weight:800;letter-spacing:-0.5px;color:${NAVY}">${safe(parts.heading)}</h1>
<p style="margin:0 0 20px;font-size:17px;line-height:1.55;color:${TEXT}">${parts.intro}</p>
</td></tr>
${code}<tr><td style="padding:0 28px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${MIST};border-radius:12px"><tr><td style="padding:18px 20px">
<div style="font-size:13px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:${TEAL};margin-bottom:10px">${safe(parts.boxTitle)}</div>
${rows}${parts.steps
  .map(
    (step, i) =>
      `<table role="presentation" cellpadding="0" cellspacing="0" style="margin-bottom:10px"><tr><td valign="top" width="34"><div style="width:26px;height:26px;border-radius:13px;background:${NAVY};color:#ffffff;font-size:14px;font-weight:700;line-height:26px;text-align:center">${i + 1}</div></td><td style="font-size:16px;line-height:1.5;color:${TEXT}">${safe(step)}</td></tr></table>`,
  )
  .join("")}
</td></tr></table>
</td></tr>
${button}<tr><td style="padding:12px 28px 28px;font-size:14px;line-height:1.5;color:${TEXT}">
${parts.help ? `<p style="margin:0 0 10px">${safe(parts.help)}</p>` : ""}
<p style="margin:0;color:#7a8396">${safe(parts.smallPrint)}</p>${
    parts.footer
      ? `<p style="margin:10px 0 0;color:#7a8396">${safe(parts.footer.address)}</p><p style="margin:10px 0 0;color:#7a8396"><a href="${safe(parts.footer.unsubscribe)}" style="color:#7a8396">Stop emails like this</a></p>`
      : ""
  }
</td></tr>
</table>
</td></tr></table>
</body></html>`;
}

export const strong = (text: string) =>
  `<strong style="color:${NAVY}">${safe(text)}</strong>`;
