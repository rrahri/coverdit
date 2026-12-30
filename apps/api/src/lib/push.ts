import type { NotificationSettings } from "@coverdit/shared";
import { eq, inArray } from "drizzle-orm";
import { getDb } from "../db/client";
import { pushTokens, wallManagers } from "../db/schema";
import type { Env } from "../env";
import { readAppSettings } from "../routes/appConfig";
import { logger } from "./logger";

// Notifications go through Expo's service, which passes them to Apple and Google.
const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const BATCH = 100;

export type PushMessage = {
  title: string;
  body: string;
  // The screen a tap opens, as a path inside the app such as "/manage".
  url: string;
};

type Kind = Exclude<keyof NotificationSettings, "enabled">;

// Sends one message to every phone these people have turned notifications on for.
// Like email, it never throws: a notification is a courtesy, and a failure must
// not undo the claim, gift or hand-over it describes.
export async function pushToUsers(
  env: Env,
  kind: Kind,
  userIds: (string | null | undefined)[],
  message: PushMessage,
): Promise<void> {
  try {
    const ids = [...new Set(userIds.filter((id): id is string => Boolean(id)))];
    if (!ids.length) return;
    const { notifications } = await readAppSettings(env.DATABASE_URL);
    if (!notifications.enabled || !notifications[kind]) return;
    const db = getDb(env.DATABASE_URL);
    const phones = await db
      .select({ token: pushTokens.token })
      .from(pushTokens)
      .where(inArray(pushTokens.userId, ids));
    const gone: string[] = [];
    for (let at = 0; at < phones.length; at += BATCH) {
      const batch = phones.slice(at, at + BATCH);
      const response = await fetch(EXPO_PUSH_URL, {
        method: "POST",
        headers: {
          accept: "application/json",
          "content-type": "application/json",
          ...(env.EXPO_ACCESS_TOKEN
            ? { authorization: `Bearer ${env.EXPO_ACCESS_TOKEN}` }
            : {}),
        },
        body: JSON.stringify(
          batch.map(({ token }) => ({
            to: token,
            title: message.title,
            body: message.body,
            data: { url: message.url },
            sound: "default",
            channelId: "default",
          })),
        ),
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) {
        logger.warn("push_failed", { kind, status: response.status });
        continue;
      }
      const result = (await response.json().catch(() => null)) as {
        data?: { status?: string; details?: { error?: string } }[];
      } | null;
      result?.data?.forEach((ticket, i) => {
        if (ticket.status !== "error") return;
        // The app was removed from that phone, so stop sending there.
        if (ticket.details?.error === "DeviceNotRegistered") {
          const phone = batch[i];
          if (phone) gone.push(phone.token);
        } else {
          logger.warn("push_refused", { kind, error: ticket.details?.error });
        }
      });
    }
    if (gone.length) {
      await db.delete(pushTokens).where(inArray(pushTokens.token, gone));
    }
  } catch (err) {
    logger.warn("push_failed", {
      kind,
      error: err instanceof Error ? err.name : "unknown",
    });
  }
}

// The same, to everyone who manages a business's wall.
export async function pushToManagers(
  env: Env,
  kind: Kind,
  signupId: string,
  message: PushMessage,
): Promise<void> {
  try {
    const managers = await getDb(env.DATABASE_URL)
      .select({ userId: wallManagers.userId })
      .from(wallManagers)
      .where(eq(wallManagers.signupId, signupId));
    await pushToUsers(
      env,
      kind,
      managers.map((manager) => manager.userId),
      message,
    );
  } catch (err) {
    logger.warn("push_failed", {
      kind,
      error: err instanceof Error ? err.name : "unknown",
    });
  }
}

// Sends after the answer has gone back, so Expo being slow never slows the app.
export function afterResponse(
  c: { executionCtx: { waitUntil(promise: Promise<unknown>): void } },
  sending: Promise<void>,
): Promise<void> | undefined {
  try {
    c.executionCtx.waitUntil(sending);
    return undefined;
  } catch {
    // No such thing in tests: wait for it instead.
    return sending;
  }
}
