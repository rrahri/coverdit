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

// What kind of place a business or group is. Used to filter the partner map.
export const MERCHANT_CATEGORIES = [
  "grocery",
  "restaurant",
  "cafe",
  "barber_salon",
  "clothing",
  "pharmacy",
  "laundry",
  "transit",
  "pantry",
  "shelter",
  "other",
] as const;
export const MerchantCategorySchema = z.enum(MERCHANT_CATEGORIES);
export type MerchantCategory = z.infer<typeof MerchantCategorySchema>;

const usState = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{2}$/);
const usZip = z
  .string()
  .trim()
  .regex(/^\d{5}(-\d{4})?$/);
// Named websiteUrl in the request because the sign-up form's spam trap is a hidden
// field called "website".
const websiteUrl = z
  .string()
  .trim()
  .max(200)
  .regex(/^https?:\/\/[^\s<>"']+\.[^\s<>"']+$/i)
  .optional();

export const SignupRequestSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("organization"),
    email,
    organizationName: shortText,
    organizationType: OrganizationTypeSchema,
    contactName: shortText,
    phone: z.string().trim().max(32).optional(),
    // Where people would go. Shown on the partner map once an admin approves.
    address: shortText,
    city: z.string().trim().min(1).max(80),
    state: usState,
    postalCode: usZip,
    category: MerchantCategorySchema,
    websiteUrl,
    description: z.string().trim().max(140).optional(),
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
  address: z.string().nullable(),
  city: z.string().nullable(),
  state: z.string().nullable(),
  category: z.string().nullable(),
  website: z.string().nullable(),
  description: z.string().nullable(),
  latitude: z.number().nullable(),
  longitude: z.number().nullable(),
  showOnMap: z.boolean(),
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

// Someone shown on the Team page.
export const TEAM_MAX = 12;
export const TeamMemberSchema = z.object({
  name: z.string().trim().min(1).max(80),
  role: z.string().trim().max(80),
  bio: z.string().trim().max(400),
});
export type TeamMember = z.infer<typeof TeamMemberSchema>;

export const SiteSettingsSchema = z.object({
  trust: z.array(TrustSignalSchema).length(TRUST_SIGNAL_COUNT),
  // Empty hides the address everywhere on the website.
  contactEmail: z.union([z.literal(""), email]),
  // The About page's text; a blank line starts a new paragraph. Empty leaves the
  // text written into the page. Both default so settings saved earlier still load.
  about: z.string().trim().max(3000).default(""),
  // The Team page. Empty hides the page from the menu.
  team: z.array(TeamMemberSchema).max(TEAM_MAX).default([]),
});
export type SiteSettings = z.infer<typeof SiteSettingsSchema>;

export const DEFAULT_SITE_SETTINGS: SiteSettings = {
  trust: [
    { enabled: false, title: "A registered nonprofit", text: "" },
    { enabled: false, title: "Payments handled by Stripe", text: "" },
    { enabled: false, title: "Every dollar accounted for", text: "" },
  ],
  contactEmail: "hello@coverdit.org",
  about: "",
  team: [],
};

// An admin moving a pin by hand, or hiding a business from the map.
export const AdminMapUpdateSchema = z
  .object({
    showOnMap: z.boolean().optional(),
    latitude: z.number().min(-90).max(90).optional(),
    longitude: z.number().min(-180).max(180).optional(),
  })
  .refine((v) => (v.latitude === undefined) === (v.longitude === undefined), {
    message: "Send latitude and longitude together.",
    path: ["latitude"],
  });
export type AdminMapUpdate = z.infer<typeof AdminMapUpdateSchema>;

// An approved partner as the public map shows it.
export const MerchantSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  category: z.string(),
  givesForFree: z.boolean(),
  address: z.string(),
  city: z.string(),
  state: z.string(),
  postalCode: z.string(),
  latitude: z.number(),
  longitude: z.number(),
  website: z.string().nullable(),
  description: z.string().nullable(),
  logoUrl: z.string().nullable(),
});
export type Merchant = z.infer<typeof MerchantSchema>;
export const MerchantsResponseSchema = z.object({
  merchants: z.array(MerchantSchema),
});
export type MerchantsResponse = z.infer<typeof MerchantsResponseSchema>;
