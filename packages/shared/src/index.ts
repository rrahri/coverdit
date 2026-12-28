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

// Admin portal. Passwords are never sent back and never logged.
export const ADMIN_PASSWORD_MIN = 12;
export const AdminLoginSchema = z.object({
  email,
  password: z.string().min(1).max(200),
});
export type AdminLogin = z.infer<typeof AdminLoginSchema>;

export const AdminSetupSchema = z.object({
  email,
  password: z.string().min(ADMIN_PASSWORD_MIN).max(200),
  setupCode: z.string().min(1).max(200),
});
export type AdminSetup = z.infer<typeof AdminSetupSchema>;

export const AdminMeSchema = z.object({ email: z.string() });
export type AdminMe = z.infer<typeof AdminMeSchema>;

// A sign-up as the admin portal lists it. The logo itself is fetched separately.
export const AdminSignupSchema = z.object({
  id: z.string().uuid(),
  kind: z.enum(["organization", "donor", "user"]),
  email: z.string(),
  name: z.string().nullable(),
  organizationName: z.string().nullable(),
  organizationType: z.string().nullable(),
  phone: z.string().nullable(),
  postalCode: z.string().nullable(),
  source: z.string().nullable(),
  hasLogo: z.boolean(),
  approvedAt: z.string().nullable(),
  createdAt: z.string(),
});
export type AdminSignup = z.infer<typeof AdminSignupSchema>;

export const AuditEntrySchema = z.object({
  id: z.string().uuid(),
  adminEmail: z.string(),
  action: z.string(),
  target: z.string().nullable(),
  detail: z.string().nullable(),
  createdAt: z.string(),
});
export type AuditEntry = z.infer<typeof AuditEntrySchema>;

// What an admin can change on the website. A trust signal can only be switched on
// once it has both a heading and a sentence, so a half-written one is never public.
export const TRUST_SIGNAL_COUNT = 3;
export const TrustSignalSchema = z
  .object({
    enabled: z.boolean(),
    title: z.string().trim().max(60),
    text: z.string().trim().max(200),
  })
  .refine((s) => !s.enabled || (s.title.length > 0 && s.text.length > 0), {
    message:
      "A trust signal needs a heading and a sentence before it is shown.",
    path: ["text"],
  });
export type TrustSignal = z.infer<typeof TrustSignalSchema>;

export const SiteSettingsSchema = z.object({
  trust: z.array(TrustSignalSchema).length(TRUST_SIGNAL_COUNT),
  // Empty hides the address everywhere on the website.
  contactEmail: z.union([z.literal(""), email]),
});
export type SiteSettings = z.infer<typeof SiteSettingsSchema>;

export const DEFAULT_SITE_SETTINGS: SiteSettings = {
  trust: [
    { enabled: false, title: "A registered nonprofit", text: "" },
    { enabled: false, title: "Payments handled by Stripe", text: "" },
    { enabled: false, title: "Every dollar accounted for", text: "" },
  ],
  contactEmail: "hello@coverdit.org",
};
