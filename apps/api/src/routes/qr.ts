import { TICKET_QR_PREFIX, inviteLink, ticketCodeFrom } from "@coverdit/shared";
import type { Context } from "hono";
import qrcode from "qrcode-generator";
import type { Env } from "../env";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function picture(c: Context<{ Bindings: Env }>, text: string) {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  const count = qr.getModuleCount();
  // A quiet border four squares wide, which scanners need.
  const edge = 4;
  let path = "";
  for (let row = 0; row < count; row++) {
    for (let col = 0; col < count; col++) {
      if (qr.isDark(row, col)) path += `M${col + edge} ${row + edge}h1v1h-1z`;
    }
  }
  const size = count + edge * 2;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size * 8}" height="${size * 8}" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#fff"/><path d="${path}" fill="#1f3359"/></svg>`;
  return c.body(svg, 200, {
    "Content-Type": "image/svg+xml",
    "Cache-Control": "public, max-age=86400, immutable",
    "X-Content-Type-Options": "nosniff",
  });
}

// A ticket's code as a QR picture, for the website and the app to show. It holds
// nothing but the code that is already on the person's screen, so it needs no
// sign-in, and it says nothing about whether such a ticket exists.
export function getTicketQr(c: Context<{ Bindings: Env }>) {
  const code = ticketCodeFrom(c.req.param("code") ?? "");
  if (!code) return c.json({ error: "not_found" }, 404);
  return picture(c, `${TICKET_QR_PREFIX}${code}`);
}

// The link a business signs up with, as a QR picture for a customer to hold up
// at the counter. It only ever holds Coverdit's own sign-up address, so it
// cannot be used to draw a code for anywhere else, and it says nothing about
// whether such an invitation exists.
export function getInviteQr(c: Context<{ Bindings: Env }>) {
  const id = (c.req.param("id") ?? "").toLowerCase();
  if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
  return picture(c, inviteLink(id));
}
