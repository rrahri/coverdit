import {
  type TeamMedia,
  WALL_MEDIA_TYPES,
  type WallMediaType,
} from "@coverdit/shared";
import type { Context } from "hono";
import { Hono } from "hono";
import type { Env } from "../env";
import { type AdminEnv, recordAudit, requireAdmin } from "../lib/adminAuth";
import { readAppSettings } from "./appConfig";
import { forgetFile, looksLike } from "./business";
import { readSiteSettings } from "./siteSettings";
import { serveMedia } from "./wall";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// Where a Team page picture is kept. Its own folder in the bucket, so a key
// an admin saves with a person can never name one of the private files there.
const fileOf = (key: string) => `team/${key}`;

export const teamAdmin = new Hono<AdminEnv>();

// Takes a photo, or a short video that loops silently, for someone on the
// Team page. The file is the request body; what it really is comes from its
// first bytes. It shows on the website once the page is saved with its key.
teamAdmin.post("/team-media", requireAdmin, async (c) => {
  const bucket = c.env.MEDIA;
  if (!bucket) return c.json({ error: "media_off" }, 503);
  const { wall } = await readAppSettings(c.env.DATABASE_URL);
  const maxVideo = wall.avatarMaxVideoMb * 1024 * 1024;
  const maxPhoto = wall.maxPhotoMb * 1024 * 1024;
  const most = Math.max(maxVideo, maxPhoto);
  const tooBig = (maxBytes: number) =>
    c.json({ error: "media_too_big", maxBytes }, 413);
  if (Number(c.req.header("content-length") ?? 0) > most) return tooBig(most);
  const bytes = new Uint8Array(await c.req.arrayBuffer());
  const type = (Object.keys(WALL_MEDIA_TYPES) as WallMediaType[]).find(
    (kind) => bytes.byteLength >= 16 && looksLike(kind, bytes),
  );
  if (!type) return c.json({ error: "media_type_not_allowed" }, 415);
  const maxBytes = WALL_MEDIA_TYPES[type] === "photo" ? maxPhoto : maxVideo;
  if (bytes.byteLength > maxBytes) return tooBig(maxBytes);
  const media: TeamMedia = { key: crypto.randomUUID(), type };
  await bucket.put(fileOf(media.key), bytes, {
    httpMetadata: { contentType: type },
  });
  await recordAudit(c, c.var.admin.email, "team_media_uploaded");
  return c.json(media);
});

// Removes the files of people who left the Team page, or whose picture was
// replaced, once the page is saved without them.
export async function forgetTeamMedia(
  bucket: R2Bucket | undefined,
  before: { media: TeamMedia | null }[],
  after: { media: TeamMedia | null }[],
) {
  const kept = new Set(after.map((person) => person.media?.key));
  for (const person of before) {
    if (person.media && !kept.has(person.media.key)) {
      await forgetFile(bucket, fileOf(person.media.key));
    }
  }
}

// Serves a picture only while it belongs to someone on the saved Team page.
// The key changes with every upload, so a copy can be kept for good.
export async function getTeamMedia(c: Context<{ Bindings: Env }>) {
  const key = c.req.param("key") ?? "";
  if (!UUID.test(key)) return c.json({ error: "not_found" }, 404);
  const { team } = await readSiteSettings(c.env.DATABASE_URL);
  const media = team.find((person) => person.media?.key === key)?.media;
  if (!media) return c.json({ error: "not_found" }, 404);
  return serveMedia(
    c,
    fileOf(key),
    media.type,
    "public, max-age=31536000, immutable",
  );
}
