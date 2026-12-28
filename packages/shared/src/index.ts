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

// A logo sent with an organization sign-up. The website shrinks the picture before
// sending it, so 200 KB is generous. SVG is left out because it can carry scripts.
export const LOGO_MAX_BYTES = 200_000;
export const LogoTypeSchema = z.enum(["image/png", "image/jpeg", "image/webp"]);
export type LogoType = z.infer<typeof LogoTypeSchema>;
export const LogoUploadSchema = z.object({
  type: LogoTypeSchema,
  // Base64 without a data: prefix. Four characters carry three bytes.
  data: z
    .string()
    .min(1)
    .max(Math.ceil(LOGO_MAX_BYTES / 3) * 4)
    .regex(/^[A-Za-z0-9+/]+={0,2}$/),
});
export type LogoUpload = z.infer<typeof LogoUploadSchema>;

// Where on the website the person came from, such as "atlanta". Free text we set
// ourselves in links; never shown back to anyone.
const source = z
  .string()
  .trim()
  .max(40)
  .regex(/^[a-z0-9-]*$/)
  .optional();

export const SignupRequestSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("organization"),
    email,
    organizationName: shortText,
    organizationType: OrganizationTypeSchema,
    contactName: shortText,
    phone: z.string().trim().max(32).optional(),
    postalCode,
    logo: LogoUploadSchema.optional(),
    source,
  }),
  z.object({
    kind: z.literal("donor"),
    email,
    name: shortText.optional(),
    postalCode,
    source,
  }),
  z.object({
    kind: z.literal("user"),
    email,
    // Any name is fine; people who pick up are never asked to prove who they are.
    name: shortText.optional(),
    postalCode,
    source,
  }),
]);
export type SignupRequest = z.infer<typeof SignupRequestSchema>;
export type SignupKind = SignupRequest["kind"];

export const SignupResponseSchema = z.object({ ok: z.literal(true) });
export type SignupResponse = z.infer<typeof SignupResponseSchema>;

// Organizations whose logo has been approved to show on the website.
export const PartnerSchema = z.object({
  name: z.string(),
  logoUrl: z.string(),
});
export type Partner = z.infer<typeof PartnerSchema>;
export const PartnersResponseSchema = z.object({
  partners: z.array(PartnerSchema),
});
export type PartnersResponse = z.infer<typeof PartnersResponseSchema>;
