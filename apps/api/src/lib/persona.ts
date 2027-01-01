import {
  type Account,
  type BusinessRole,
  BusinessRoleSchema,
  type BusinessSettings,
  IntentSchema,
  type WallPermissions,
} from "@coverdit/shared";
import { and, eq, isNull } from "drizzle-orm";
import { getDb } from "../db/client";
import { signups, users, wallManagers } from "../db/schema";
import { avatarOf } from "./avatar";

// What a session knows about its person without asking what they are.
export type SessionUser = Pick<Account, "id" | "email" | "name">;

export const roleFrom = (stored: string): BusinessRole =>
  BusinessRoleSchema.safeParse(stored).data ?? "employee";

// Adds who the person is to Coverdit: someone at a business, or a neighbor. A
// person with a business sign-up still waiting counts as that business's admin,
// so the app shows them the business side while they wait.
export async function withPersona(
  databaseUrl: string,
  user: SessionUser,
): Promise<Account> {
  const db = getDb(databaseUrl);
  const [choices, roles, waiting] = await Promise.all([
    db
      .select({
        showInFeed: users.showInFeed,
        handle: users.handle,
        intent: users.intent,
        isTester: users.isTester,
        avatarKey: users.avatarKey,
        avatarType: users.avatarType,
      })
      .from(users)
      .where(eq(users.id, user.id))
      .limit(1),
    db
      .select({ role: wallManagers.role })
      .from(wallManagers)
      .where(eq(wallManagers.userId, user.id)),
    db
      .select({ id: signups.id })
      .from(signups)
      .where(
        and(
          eq(signups.createdByUserId, user.id),
          eq(signups.kind, "organization"),
          isNull(signups.approvedAt),
        ),
      )
      .limit(1),
  ]);
  const admin =
    waiting.length > 0 || roles.some((row) => roleFrom(row.role) === "admin");
  const businessRole: BusinessRole | null = admin
    ? "admin"
    : roles.length > 0
      ? "employee"
      : null;
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    persona: businessRole ? "business" : "neighbor",
    businessRole,
    showInFeed: choices[0]?.showInFeed ?? false,
    handle: choices[0]?.handle ?? null,
    intent: IntentSchema.nullable()
      .catch(null)
      .parse(choices[0]?.intent ?? null),
    avatar: avatarOf(
      choices[0]?.avatarKey ?? null,
      choices[0]?.avatarType ?? null,
    ),
    tester: choices[0]?.isTester ?? false,
  };
}

// What a role may do at a business. An admin may do everything the settings
// allow anyone; an employee hands over tickets and sees the times, plus whatever
// an admin of Coverdit has chosen to allow.
export function permissionsFor(
  role: BusinessRole,
  business: BusinessSettings,
  // Whether a business may put items on its own wall at all.
  ownStock: boolean,
): WallPermissions {
  const admin = role === "admin";
  return {
    items: admin,
    stock: ownStock && (admin || business.employeesCanChangeStock),
    pickup: admin || business.employeesCanChangePickup,
    logo: admin,
    team: admin && business.teamEnabled,
    payments: admin && business.paymentsEnabled,
  };
}
