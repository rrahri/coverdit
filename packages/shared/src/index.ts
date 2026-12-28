import { z } from "zod";

// Shared contracts between the mobile app and the API.
// Change these first, then update the API and the app to match.

export const UserSchema = z.object({
  id: z.string().uuid(),
  email: z.string().email(),
  createdAt: z.string().datetime(),
});
export type User = z.infer<typeof UserSchema>;

export const HealthResponseSchema = z.object({
  ok: z.literal(true),
  service: z.string(),
});
export type HealthResponse = z.infer<typeof HealthResponseSchema>;

// Sign-ups from the coverdit.org website. One shape per audience.
const email = z.string().trim().toLowerCase().email().max(254);
const postalCode = z.string().trim().max(12).optional();
const shortText = z.string().trim().min(1).max(120);

export const OrganizationTypeSchema = z.enum([
  "one_location",
  "many_locations",
  "gives_for_free",
]);
export type OrganizationType = z.infer<typeof OrganizationTypeSchema>;

export const SignupRequestSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("organization"),
    email,
    organizationName: shortText,
    organizationType: OrganizationTypeSchema,
    contactName: shortText,
    phone: z.string().trim().max(32).optional(),
    postalCode,
  }),
  z.object({
    kind: z.literal("donor"),
    email,
    name: shortText.optional(),
    postalCode,
  }),
  z.object({
    kind: z.literal("user"),
    email,
    // Any name is fine; people who pick up are never asked to prove who they are.
    name: shortText.optional(),
    postalCode,
  }),
]);
export type SignupRequest = z.infer<typeof SignupRequestSchema>;
export type SignupKind = SignupRequest["kind"];

export const SignupResponseSchema = z.object({ ok: z.literal(true) });
export type SignupResponse = z.infer<typeof SignupResponseSchema>;
