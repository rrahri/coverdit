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
// The shape every email address must have: a name, an @, and a domain that ends
// in letters, such as you@example.org.
export const EMAIL_FORMAT =
  /^[a-z0-9._%+-]+@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,24}$/;
// Endings that are slips of the finger, never real ones, and what was meant.
const ENDING_SLIPS: Record<string, string> = {
  con: "com",
  cmo: "com",
  ocm: "com",
  vom: "com",
  xom: "com",
  cim: "com",
  cpm: "com",
  comm: "com",
  coom: "com",
  conm: "com",
  ney: "net",
  nte: "net",
  nett: "net",
  ogr: "org",
  orgg: "org",
  rog: "org",
  edi: "edu",
};
// Misspellings of the mail services most people use.
const DOMAIN_SLIPS: Record<string, string> = {
  "gmial.com": "gmail.com",
  "gmai.com": "gmail.com",
  "gmal.com": "gmail.com",
  "gamil.com": "gmail.com",
  "gnail.com": "gmail.com",
  "gmaill.com": "gmail.com",
  "gmail.co": "gmail.com",
  "gmail.cm": "gmail.com",
  "gmail.om": "gmail.com",
  "hotmial.com": "hotmail.com",
  "hotmai.com": "hotmail.com",
  "hotmal.com": "hotmail.com",
  "hotmail.co": "hotmail.com",
  "yaho.com": "yahoo.com",
  "yahooo.com": "yahoo.com",
  "yhaoo.com": "yahoo.com",
  "yahoo.co": "yahoo.com",
  "outlok.com": "outlook.com",
  "outloo.com": "outlook.com",
  "outlook.co": "outlook.com",
  "iclod.com": "icloud.com",
  "icloud.co": "icloud.com",
};
// When an address looks mistyped, the address that was probably meant; otherwise
// null. Mail to "name@shop.con" goes nowhere, so it is caught before it is saved.
export function emailSuggestion(address: string): string | null {
  const typed = address.trim().toLowerCase();
  const at = typed.lastIndexOf("@");
  if (at < 1) return null;
  const domain = typed.slice(at + 1);
  const meant = DOMAIN_SLIPS[domain];
  if (meant) return `${typed.slice(0, at)}@${meant}`;
  const dot = domain.lastIndexOf(".");
  const ending = ENDING_SLIPS[domain.slice(dot + 1)];
  if (dot < 1 || !ending) return null;
  return `${typed.slice(0, at)}@${domain.slice(0, dot)}.${ending}`;
}

const email = z.string().trim().toLowerCase().max(254).regex(EMAIL_FORMAT);
// An address someone is typing in for the first time. One already on an account
// is only held to the format, so nobody is locked out of signing in.
const newEmail = email.refine((address) => !emailSuggestion(address), {
  message: "email_typo",
});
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
// A prospect's logo goes in an email, and some email programs cannot show WebP.
export const EmailLogoTypeSchema = z.enum(["image/png", "image/jpeg"]);
// Which file is the brand's own logo, when an admin has uploaded one.
export const BrandLogoSchema = z.object({
  logoKey: z.string().uuid(),
  logoType: EmailLogoTypeSchema,
});
export type BrandLogo = z.infer<typeof BrandLogoSchema>;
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
  "farm",
  "gas_station",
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
    email: newEmail,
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
    // The kind of place in the business's own words, kept only when it chose
    // "Something else".
    categoryOther: z.string().trim().max(60).optional(),
    websiteUrl,
    description: z.string().trim().max(140).optional(),
    // When people can come, in the business's own words.
    hours: z.string().trim().max(200).optional(),
    logo: LogoUploadSchema.optional(),
    source,
    // The suggestion whose link the business came from, when it came from one.
    ref: z.string().uuid().optional(),
  }),
  z.object({
    kind: z.literal("donor"),
    email: newEmail,
    name: shortText.optional(),
    postalCode,
    source,
  }),
  z.object({
    kind: z.literal("user"),
    email: newEmail,
    // Any name is fine; people who pick up are never asked to prove who they are.
    name: shortText.optional(),
    postalCode,
    source,
  }),
]);
export type SignupRequest = z.infer<typeof SignupRequestSchema>;

// A business gives its website's address and gets back what the page says about
// it, to fill the sign-up form. Every field is a suggestion the person can change;
// null means the page did not say.
export const SignupPrefillRequestSchema = z.object({
  url: z.string().trim().min(4).max(200),
});
const suggestion = (max: number) => z.string().max(max).nullable();
export const SignupPrefillSchema = z.object({
  organizationName: suggestion(120),
  address: suggestion(120),
  city: suggestion(80),
  state: suggestion(2),
  postalCode: suggestion(10),
  phone: suggestion(32),
  hours: suggestion(200),
  description: suggestion(140),
  category: MerchantCategorySchema.nullable(),
});
export type SignupPrefill = z.infer<typeof SignupPrefillSchema>;
export const SignupPrefillResponseSchema = z.object({
  suggestion: SignupPrefillSchema,
});
// Whether the sign-up forms should offer it at all.
export const SignupPrefillStatusSchema = z.object({ enabled: z.boolean() });
export type SignupPrefillResponse = z.infer<typeof SignupPrefillResponseSchema>;
export type SignupPrefillStatus = z.infer<typeof SignupPrefillStatusSchema>;
export type SignupKind = SignupRequest["kind"];

// One address offered while someone types theirs. The ZIP can be empty when the map
// does not know it.
export const AddressSuggestionSchema = z.object({
  address: z.string(),
  city: z.string(),
  state: z.string(),
  postalCode: z.string(),
});
export type AddressSuggestion = z.infer<typeof AddressSuggestionSchema>;
export const AddressSuggestResponseSchema = z.object({
  suggestions: z.array(AddressSuggestionSchema),
});
export type AddressSuggestResponse = z.infer<
  typeof AddressSuggestResponseSchema
>;

export const SignupResponseSchema = z.object({
  ok: z.literal(true),
  // Whether businesses that sign up are being sent a confirmation email.
  confirmation: z.boolean().default(false),
});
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
  // The app account that sent this sign-up. Approving lets it manage the wall.
  applicantEmail: z.string().nullable().default(null),
  phone: z.string().nullable(),
  postalCode: z.string().nullable(),
  address: z.string().nullable(),
  city: z.string().nullable(),
  state: z.string().nullable(),
  category: z.string().nullable(),
  categoryOther: z.string().nullable().default(null),
  website: z.string().nullable(),
  hours: z.string().nullable().default(null),
  description: z.string().nullable(),
  latitude: z.number().nullable(),
  longitude: z.number().nullable(),
  showOnMap: z.boolean(),
  source: z.string().nullable(),
  hasLogo: z.boolean(),
  approvedAt: z.string().nullable(),
  hiddenAt: z.string().nullable(),
  isTest: z.boolean().default(false),
  createdAt: z.string(),
});
export type AdminSignup = z.infer<typeof AdminSignupSchema>;

// A person with an account in the mobile app, as the admin portal lists them.
// A person's picture: a photo, or a short video that plays silently in a
// loop. The address is the API's own and changes with every upload.
export const AvatarSchema = z.object({
  kind: z.enum(["photo", "video"]),
  url: z.string(),
});
export type Avatar = z.infer<typeof AvatarSchema>;

export const AdminUserSchema = z.object({
  id: z.string().uuid(),
  email: z.string(),
  name: z.string().nullable(),
  // "apple", "google" or "password".
  signInWith: z.array(z.string()),
  gifts: z.number().int(),
  hiddenAt: z.string().nullable(),
  isTester: z.boolean().default(false),
  createdAt: z.string(),
  avatar: AvatarSchema.nullable().default(null),
  handle: z.string().nullable().default(null),
});
export type AdminUser = z.infer<typeof AdminUserSchema>;

// What an amount of a gift went to: helping a person, or kept to help run
// Coverdit. Either way the money is already in Coverdit's Stripe balance; this
// is the record of what it was for. A gift given for a city is only ever for
// a person there.
export const GiftPurposeSchema = z.enum(["person", "coverdit"]);
export type GiftPurpose = z.infer<typeof GiftPurposeSchema>;
// As recorded: the two above, or "business" when it covered items at one,
// which puts them on its wall.
export const GiftUseSchema = z.enum(["person", "coverdit", "business"]);

// Gifts of money not tied to one place, as an admin sees them: by the city the
// giver chose, or "anywhere" when they chose none (`area` null).
export const AdminGiftSchema = z.object({
  id: z.string().uuid(),
  area: z.string().nullable(),
  giftCents: z.number().int(),
  tipCents: z.number().int(),
  feeCents: z.number().int(),
  status: z.enum(["paid", "refunded"]),
  paidAt: z.string(),
  // Null once the giver's account has been deleted.
  giverEmail: z.string().nullable(),
  giverName: z.string().nullable(),
  // How much of it an admin has used to help someone, and each use. A gift can
  // be split across several; together they never come to more than the gift.
  appliedCents: z.number().int(),
  applications: z.array(
    z.object({
      id: z.string().uuid(),
      cents: z.number().int(),
      purpose: GiftUseSchema,
      note: z.string().nullable(),
      appliedBy: z.string(),
      appliedAt: z.string(),
    }),
  ),
  // True when an admin, not the giver, pointed it at its city.
  cityAssigned: z.boolean().default(false),
});
// What an admin sends to cover items at a business from gifts of money: from
// the gifts with no city (`area` null) or from the business's own city.
export const ApplyToBusinessRequestSchema = z.object({
  area: z.string().trim().min(1).max(120).nullable(),
  itemId: z.string().uuid(),
  quantity: z.number().int().min(1).max(50),
});
// Pointing a gift with no city at a city, or (null) taking that back.
export const AssignCityRequestSchema = z.object({
  area: z
    .object({
      city: z.string().trim().min(1).max(100),
      state: z.string().trim().min(1).max(50),
    })
    .nullable(),
});
// The businesses an admin can cover items at, with what each offers.
export const GiftPlacesResponseSchema = z.object({
  places: z.array(
    z.object({
      id: z.string().uuid(),
      name: z.string(),
      area: z.string().nullable(),
      items: z.array(
        z.object({
          id: z.string().uuid(),
          name: z.string(),
          priceCents: z.number().int(),
        }),
      ),
    }),
  ),
});
export type GiftPlacesResponse = z.infer<typeof GiftPlacesResponseSchema>;
export type AdminGift = z.infer<typeof AdminGiftSchema>;
// What an admin sends to apply a gift: how much of it, or nothing for all that
// is left. The note says what it went to, such as "Two meals at Corner Cafe",
// and never who received it.
export const ApplyGiftRequestSchema = z.object({
  cents: z.number().int().positive().optional(),
  purpose: GiftPurposeSchema.default("person"),
  note: z.string().trim().max(200).optional(),
});
// What an admin sends to apply an amount from a whole city's gifts, or from
// the gifts with no city (`area` null). It is drawn from the oldest gifts
// first. `area` is the city as the list names it, such as "Atlanta, GA".
export const ApplyAreaRequestSchema = z.object({
  area: z.string().trim().min(1).max(120).nullable(),
  cents: z.number().int().positive(),
  purpose: GiftPurposeSchema.default("person"),
  note: z.string().trim().max(200).optional(),
});
// One business's money, as an admin sees it: what givers covered there, what
// has been handed over and paid to the business, what is still owed to it, and
// the gifts of money given for its city. It never says who received an item.
export const AdminBusinessUnitSchema = z.object({
  id: z.string().uuid(),
  // "waiting" on the wall, "held" on someone's ticket, "handed" over, or
  // "void".
  status: z.enum(["waiting", "held", "handed", "void"]),
  // What the giver paid for this one.
  cents: z.number().int(),
  handedAt: z.string().nullable(),
  // Set once the business was paid for it.
  paidCents: z.number().int().nullable(),
  paidAt: z.string().nullable(),
  transferId: z.string().nullable(),
});
export const AdminBusinessGiftSchema = z.object({
  id: z.string().uuid(),
  item: z.string(),
  quantity: z.number().int(),
  giftCents: z.number().int(),
  tipCents: z.number().int(),
  feeCents: z.number().int(),
  status: z.enum(["paid", "refunded"]),
  paidAt: z.string(),
  giverEmail: z.string().nullable(),
  giverName: z.string().nullable(),
  // Stripe's name for the payment, to find it there.
  paymentId: z.string().nullable(),
  units: z.array(AdminBusinessUnitSchema),
});
export const AdminBusinessMoneySchema = z.object({
  business: z.object({
    id: z.string().uuid(),
    name: z.string(),
    area: z.string().nullable(),
    // Whether it can be paid: "ready", "started" (bank details not finished)
    // or "none".
    payouts: z.enum(["ready", "started", "none"]),
  }),
  totals: z.object({
    // Paid gifts for items here, and what they came to without extras or fees.
    gifts: z.number().int(),
    givenCents: z.number().int(),
    // Items those gifts put on the wall, by where each is now.
    waiting: z.number().int(),
    waitingCents: z.number().int(),
    handed: z.number().int(),
    // Paid to the business, and handed over but not paid yet: its balance.
    paidCents: z.number().int(),
    owedCents: z.number().int(),
    refundedCents: z.number().int(),
  }),
  // Gifts of money given for the business's city, and how much is applied.
  city: z
    .object({
      area: z.string(),
      count: z.number().int(),
      giftCents: z.number().int(),
      appliedCents: z.number().int(),
    })
    .nullable(),
  // The latest gifts, newest first, each with its items.
  gifts: z.array(AdminBusinessGiftSchema),
});
export type AdminBusinessMoney = z.infer<typeof AdminBusinessMoneySchema>;

export const AdminGiftsResponseSchema = z.object({
  // One line for each city, and one with `area` null for anywhere. Refunded
  // gifts are left out of the counts and sums.
  areas: z.array(
    z.object({
      area: z.string().nullable(),
      count: z.number().int(),
      giftCents: z.number().int(),
      // How much of that an admin has applied, and how much of what was
      // applied was kept to help run Coverdit.
      appliedCents: z.number().int(),
      coverditCents: z.number().int(),
    }),
  ),
  // The latest, newest first.
  gifts: z.array(AdminGiftSchema),
  // What givers added on top to help run Coverdit, over every paid gift of
  // any kind. It is Coverdit's already and needs no applying.
  extraCents: z.number().int(),
  extraCount: z.number().int(),
});
export type AdminGiftsResponse = z.infer<typeof AdminGiftsResponseSchema>;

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
// Their picture: a photo, or a short video that loops silently. The website
// shows it from `/team/media/<key>`.
export const TeamMediaSchema = z.object({
  key: z.string().uuid(),
  type: z.enum([
    "image/jpeg",
    "image/png",
    "image/webp",
    "video/mp4",
    "video/quicktime",
  ]),
});
export type TeamMedia = z.infer<typeof TeamMediaSchema>;
// The most a person's own words on the Team page may run to.
export const TEAM_BIO_MAX = 2000;
export const TeamMemberSchema = z.object({
  name: z.string().trim().min(1).max(80),
  role: z.string().trim().max(80),
  bio: z.string().trim().max(TEAM_BIO_MAX),
  // Null shows their initials. It defaults so a page saved earlier still loads.
  media: TeamMediaSchema.nullable().default(null),
});
export type TeamMember = z.infer<typeof TeamMemberSchema>;

export const LIST_CACHE_MAX_SECONDS = 3600;
export const SiteSettingsSchema = z.object({
  trust: z.array(TrustSignalSchema).length(TRUST_SIGNAL_COUNT),
  // Empty hides the address everywhere on the website.
  contactEmail: z.union([z.literal(""), email]),
  // The About page's text; a blank line starts a new paragraph. Empty leaves the
  // text written into the page. Both default so settings saved earlier still load.
  about: z.string().trim().max(3000).default(""),
  // The Team page. Empty hides the page from the menu.
  team: z.array(TeamMemberSchema).max(TEAM_MAX).default([]),
  // One line under the Team page's heading. Empty shows none.
  teamIntro: z.string().trim().max(200).default(""),
  // When a person's video plays there: only while their card is pointed at
  // or tapped, or all the time.
  teamVideos: z.enum(["touch", "always"]).default("touch"),
  // How solid the Team page's pictures are, in percent, and how strong the
  // navy tint laid over them is.
  teamPhotoOpacity: z.number().int().min(30).max(100).default(100),
  teamPhotoScrim: z.number().int().min(0).max(80).default(0),
  // How many lines of a person's words show before "Read more"; 0 shows all.
  teamBioLines: z.number().int().min(0).max(12).default(4),
  // How wide each card on the Team page is.
  teamCardWidth: z.enum(["standard", "wide", "widest"]).default("wide"),
  // How long a phone or browser may reuse the lists of places and partner logos
  // before asking again. 0 means every approval, hide or delete shows at once.
  listCacheSeconds: z
    .number()
    .int()
    .min(0)
    .max(LIST_CACHE_MAX_SECONDS)
    .default(0),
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
  teamIntro: "",
  teamVideos: "touch",
  teamPhotoOpacity: 100,
  teamPhotoScrim: 0,
  teamBioLines: 4,
  teamCardWidth: "wide",
  listCacheSeconds: 0,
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
  // What a place that chose "Something else" calls itself.
  categoryOther: z.string().nullable().default(null),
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
  // How many covered items are waiting on this place's wall right now.
  available: z.number().int().min(0).default(0),
  // Whether it is handing items over at this moment, by its own pickup times.
  // A place that gave no times is always open.
  openNow: z.boolean().default(true),
  // A business an admin made for trying things out. Only testers are sent one.
  test: z.boolean().default(false),
});
export type Merchant = z.infer<typeof MerchantSchema>;
// A place on the Give tab. `ready` means it is approved and has something a giver
// can pay for; otherwise it is shown as coming soon and cannot be chosen.
export const GivePlaceSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  city: z.string(),
  state: z.string(),
  logoUrl: z.string().nullable(),
  ready: z.boolean(),
  // How many items it shows that have no price yet, which people can ask for.
  hoped: z.number().int().min(0).default(0),
  test: z.boolean().default(false),
});
export type GivePlace = z.infer<typeof GivePlaceSchema>;
export const GivePlacesResponseSchema = z.object({
  places: z.array(GivePlaceSchema),
});
export type GivePlacesResponse = z.infer<typeof GivePlacesResponseSchema>;
export const MerchantsResponseSchema = z.object({
  merchants: z.array(MerchantSchema),
});
export type MerchantsResponse = z.infer<typeof MerchantsResponseSchema>;

// ---- The mobile app

// What an admin can change in the mobile app without a store release or an
// over-the-air update. Every field has a default, so settings saved by an older
// version still load after a new field is added.
const cents = z.number().int().min(0);
export const PAYMENT_FLOOR_CENTS = 100;
export const PAYMENT_CEILING_CENTS = 100_000;

export const PaymentSettingsSchema = z
  .object({
    // Off until the Stripe account and Apple's nonprofit approval are in place.
    enabled: z.boolean().default(false),
    presetCents: z.array(cents).min(1).max(4).default([1000, 2500, 5000]),
    minCents: cents.min(PAYMENT_FLOOR_CENTS).default(100),
    maxCents: cents.max(PAYMENT_CEILING_CENTS).default(50_000),
    tipPercents: z
      .array(z.number().int().min(0).max(30))
      .min(1)
      .max(5)
      .default([0, 1, 5, 10, 15]),
    defaultTipPercent: z.number().int().min(0).max(30).default(5),
    // A processing fee added to what the giver pays, so that what is left after
    // the card company takes its share is the whole gift and anything extra.
    // The card company takes a percent of everything charged plus a fixed
    // amount; these two are its rates, and `giftTotals` works the fee out from
    // them. The giver always pays it unless `feeOptional` lets them take it off.
    feeEnabled: z.boolean().default(true),
    feePercent: z.number().min(0).max(10).multipleOf(0.1).default(2.9),
    feeFixedCents: z.number().int().min(0).max(500).default(30),
    feeOptional: z.boolean().default(false),
    // Email the giver a receipt once Stripe has the money.
    receiptEmail: z.boolean().default(true),
    // Let people give from the website's Give page as well as in the app. The
    // page hides itself when this is off; the API takes a gift from either.
    webEnabled: z.boolean().default(true),
    // Offer Apple Pay and Google Pay on the website's Give page, above the
    // card form, on a phone or browser that has one set up. Off, the page
    // takes a typed card only.
    webWalletsEnabled: z.boolean().default(true),
    // Let a gift that is not tied to one place be given to a city where an
    // approved business is. Off, every such gift is for anywhere.
    cityChoiceEnabled: z.boolean().default(true),
  })
  .refine((p) => p.minCents <= p.maxCents, {
    message: "The smallest gift must not be more than the largest.",
    path: ["minCents"],
  })
  .refine(
    (p) => p.presetCents.every((c) => c >= p.minCents && c <= p.maxCents),
    {
      message:
        "Each suggested amount must be between the smallest and largest.",
      path: ["presetCents"],
    },
  )
  .refine((p) => p.tipPercents.includes(p.defaultTipPercent), {
    message: "The tip chosen at first must be one of the choices.",
    path: ["defaultTipPercent"],
  });

// Walls: what a business may put up, and how claiming works.
export const WallSettingsSchema = z.object({
  // Off shows walls and lets givers cover items, but nobody can claim one.
  claimsEnabled: z.boolean().default(true),
  // How long a claimed item is held for the person before it goes back on the wall.
  holdMinutes: z.number().int().min(5).max(1440).default(60),
  // Tickets one person may hold at the same time, and claims in any 24 hours.
  maxActiveTickets: z.number().int().min(1).max(5).default(1),
  maxClaimsPerDay: z.number().int().min(1).max(20).default(2),
  // Claiming without an account. A guest is a phone or browser, so the limits are
  // tighter: one item held at a time, for less long, fewer in any 24 hours, and a
  // cap on how many one internet connection may claim in 24 hours (a shelter or
  // library shares one connection, so this one is roomy).
  guestClaimsEnabled: z.boolean().default(true),
  guestHoldMinutes: z.number().int().min(5).max(1440).default(30),
  guestMaxClaimsPerDay: z.number().int().min(1).max(20).default(1),
  guestMaxClaimsPerNetworkPerDay: z.number().int().min(1).max(500).default(20),
  // The most a business may charge for one item, items on one wall, and items of
  // one kind a business may put up from its own stock.
  maxItemCents: cents.max(PAYMENT_CEILING_CENTS).default(10_000),
  maxItems: z.number().int().min(1).max(100).default(30),
  maxOwnStock: z.number().int().min(1).max(500).default(50),
  // Let a business put an item on its wall itself, without a giver covering
  // it. Off, an item is on a wall only once a giver has covered it.
  ownStockEnabled: z.boolean().default(false),
  // For someone who has given: the home screen is about giving, finding help
  // moves to their You page, and tickets show only when they hold one.
  giverFocus: z.boolean().default(true),
  // The feed of who covered what, in the app and on the website, and who may
  // see it: anyone, or only people who are signed in.
  feedEnabled: z.boolean().default(true),
  feedAudience: z.enum(["public", "signed_in"]).default("public"),
  // Someone who has given sees only "Cover" on a wall, and "Claim" once they
  // say "I need something" on their You page. Off, everyone sees both.
  giversCoverOnly: z.boolean().default(true),
  // Show a wall's items that have no price yet, each with "I'd cover this"
  // for a signed-in neighbor. Off, such an item is seen only by the business.
  itemInterestEnabled: z.boolean().default(true),
  // Someone with no account may ask too, once for each phone or browser.
  itemInterestGuests: z.boolean().default(true),
  // An item a giver paid for cannot be claimed until the business has a
  // payout account that is ready, since that is how the business is paid for
  // it. It waits on the wall as "available soon". What a business puts up
  // itself is never held back. Only while payouts are switched on.
  claimNeedsPayoutAccount: z.boolean().default(false),
  // Ask a signed-in neighbor once whether they need something or want to
  // give, remember it on their account, and show them only that side of the
  // app: no giving, prices or business links for someone who needs something.
  intentEnabled: z.boolean().default(true),
  // How the app's Places tab opens. A signed-in person who switches to the
  // other view gets that one back next time, on the same phone.
  placesView: z.enum(["list", "map"]).default("list"),
  // Let a person add a picture of themselves: a photo, or a short video that
  // loops silently. It is shown wherever their name is.
  // Let a person choose a public name of their own, shown in the feed in
  // place of their first name and last initial.
  handlesEnabled: z.boolean().default(true),
  avatarsEnabled: z.boolean().default(true),
  avatarMaxVideoMb: z.number().int().min(1).max(30).default(8),
  avatarMaxVideoSeconds: z.number().int().min(2).max(15).default(5),
  // A picture or short video of each item, so nobody has to read to know what it is.
  mediaEnabled: z.boolean().default(true),
  maxPhotoMb: z.number().int().min(1).max(20).default(10),
  maxVideoMb: z.number().int().min(1).max(90).default(50),
  maxVideoSeconds: z.number().int().min(3).max(120).default(30),
  // Off shows a video's first picture with a play button, which uses less mobile
  // data. On plays it silently, over and over, as soon as it is on screen.
  videoAutoplay: z.boolean().default(false),
  // Refuse a claim made outside the days and times a business set for pickup.
  // Off still shows the times.
  pickupTimesEnforced: z.boolean().default(true),
  // Stop taking claims this many minutes before pickup ends for the day, so
  // nobody is handed a ticket they have no time to use. A ticket never lasts
  // past the end of pickup, whatever this is.
  lastClaimMinutes: z.number().int().min(0).max(120).default(10),
  // Let someone signed in say when they will collect what they claimed, so
  // the business can plan. It is held until then and a little after, never
  // past the end of pickup and never longer after the claim than the limit.
  pickupTimeEnabled: z.boolean().default(true),
  pickupTimeMaxMinutes: z.number().int().min(15).max(720).default(240),
  pickupTimeGraceMinutes: z.number().int().min(0).max(120).default(15),
  // Let a business confirm each pickup itself, suggest another time or offer
  // another item. Off, every claim is confirmed at once, as is a claim the
  // business has not answered after this many minutes.
  approvalEnabled: z.boolean().default(true),
  approvalMinutes: z.number().int().min(2).max(120).default(15),
  // Let someone who picked an item up send a ready-made thank-you to the
  // business and to the giver. It never says who they are.
  thanksEnabled: z.boolean().default(true),
  // Let a business say how many of an item givers may cover in a day. Off, any
  // limit a business set is ignored.
  coverLimitsEnabled: z.boolean().default(true),
  // How long a place in today's limit is kept for a giver who has started paying
  // and not finished.
  coverHoldMinutes: z.number().int().min(1).max(120).default(15),
  // Show a QR code on a ticket, and let a business scan it with the camera. Off
  // leaves the code to be read and typed.
  scanEnabled: z.boolean().default(true),
});
export type WallSettings = z.infer<typeof WallSettingsSchema>;

// What a business sees while it gets started.
export const BusinessSettingsSchema = z.object({
  // The list of first steps on "Your business". Off hides it for everyone.
  checklistEnabled: z.boolean().default(true),
  // Whether a business can add or change its own logo from the app, and the
  // biggest file it may send.
  logoUploadEnabled: z.boolean().default(true),
  maxLogoMb: z.number().int().min(1).max(10).default(2),
  // Email a business when its sign-up arrives. Needs an email service set up.
  confirmationEmailEnabled: z.boolean().default(true),
  // Let a business give its website so the sign-up form can fill itself in.
  // Needs the OPENROUTER_API_KEY secret. The model is an OpenRouter model name,
  // and the limit is how many websites may be read in any 24 hours.
  prefillEnabled: z.boolean().default(true),
  prefillModel: z
    .string()
    .trim()
    .regex(/^[\w.~:/-]{3,80}$/)
    .default("anthropic/claude-haiku-5.5"),
  prefillDailyLimit: z.number().int().min(0).max(5000).default(200),
  // Approving a sign-up that was sent without an app account emails its address a
  // one-time code to set up a sign-in. How many days any such code lasts.
  inviteOnApproval: z.boolean().default(true),
  // Let a business set up its wall (items, photos, pickup times) while it waits
  // for approval: its first email carries a link and a one-time code. Nothing it
  // adds is public until an admin approves it.
  setupBeforeApproval: z.boolean().default(true),
  inviteDays: z.number().int().min(1).max(30).default(7),
  // Someone who works at a business sees only the business side of the app and
  // the website once signed in. Off lets them also give and claim as a neighbor.
  businessOnlyWhenSignedIn: z.boolean().default(true),
  // Let a business's admins add employees and other admins themselves.
  teamEnabled: z.boolean().default(true),
  // What an employee may do beyond handing over tickets and seeing the times.
  employeesCanChangeStock: z.boolean().default(true),
  // Tell a business who covered an item: the giver's short name, how long
  // they have been giving, and where. Off, it is only ever "a neighbor".
  giverDetailsShown: z.boolean().default(true),
  // Show a business who claimed an item, when that person was signed in: the
  // name and email on their account. A guest is only ever "a guest".
  claimerDetailsShown: z.boolean().default(true),
  employeesCanChangePickup: z.boolean().default(false),
  // Show a business's admins the money screens: what neighbors paid for, and the
  // payout account. Setting up a payout account needs Stripe Connect, which is
  // not switched on yet; until it is, the screen says so.
  paymentsEnabled: z.boolean().default(true),
  // Pay a business for what neighbors paid for, once it has handed it over,
  // into the bank account it gave Stripe. Off, nothing is sent and a business
  // cannot set an account up; what it is owed is kept and sent when this is on.
  payoutsEnabled: z.boolean().default(true),
  // Let a business's admins disconnect their payout account themselves.
  payoutDisconnectEnabled: z.boolean().default(true),
  // Show a business on the Give tab as "coming soon", greyed out, from the
  // moment it signs up until it is approved and has something to cover. Its
  // name, town and logo are then public before anyone has approved it.
  comingSoonOnGive: z.boolean().default(true),
  // Let a signed-in person tell us about a business that should be on
  // Coverdit. It goes to the admin's Prospects tab with their name on it.
  suggestionsEnabled: z.boolean().default(true),
  // How many one person may send in a day.
  suggestionsPerDay: z.number().int().min(1).max(50).default(5),
  // On the counter's Today screen, how many minutes before a hold runs out
  // its countdown turns amber. It turns red at half of that.
  claimWarnMinutes: z.number().int().min(1).max(60).default(10),
  // The line at the top of the card a person shows a business's staff, and of
  // the email the business is sent.
  inviteHeadline: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .default("Neighbors want to pay for essentials at your business."),
  // Let the person send the sign-up link to an address the business gives,
  // and how many such emails one person may send in a day.
  inviteEmailEnabled: z.boolean().default(true),
  inviteEmailsPerDay: z.number().int().min(1).max(20).default(3),
});
export type BusinessSettings = z.infer<typeof BusinessSettingsSchema>;

// Notifications sent to phones that have turned them on. Each kind has its own
// switch; `enabled` off stops all of them and hides the choice in the app.
export const NotificationSettingsSchema = z.object({
  enabled: z.boolean().default(true),
  // To a business, when someone claims one of its items.
  claimToBusiness: z.boolean().default(true),
  // To a business, when a neighbor covers one of its items.
  coveredToBusiness: z.boolean().default(true),
  // To a giver, when something they covered is handed over.
  pickedUpToGiver: z.boolean().default(true),
  // To a giver or a business, when whoever picked an item up says thank you.
  thanks: z.boolean().default(true),
  // Emails to the people who run a business, whether or not they have the app.
  coveredEmailToBusiness: z.boolean().default(true),
  // To whoever claimed, when the business confirms or suggests a change.
  pickupToClaimer: z.boolean().default(true),
  claimEmailToBusiness: z.boolean().default(true),
});
export type NotificationSettings = z.infer<typeof NotificationSettingsSchema>;

// The address Expo gives a phone for notifications.
export const PushTokenInputSchema = z.object({
  token: z.string().regex(/^Expo(nent)?PushToken\[[\w-]{10,200}\]$/),
  platform: z.enum(["ios", "android"]),
});
export type PushTokenInput = z.infer<typeof PushTokenInputSchema>;

export const AppSettingsSchema = z.object({
  payments: PaymentSettingsSchema.default({}),
  notifications: NotificationSettingsSchema.default({}),
  wall: WallSettingsSchema.default({}),
  business: BusinessSettingsSchema.default({}),
  welcome: z
    .object({
      videoEnabled: z.boolean().default(true),
      // Empty plays the video that ships inside the app.
      videoUrl: z
        .union([
          z.literal(""),
          z
            .string()
            .trim()
            .max(300)
            .regex(/^https:\/\/\S+$/),
        ])
        .default(""),
    })
    .default({}),
  loading: z
    .object({
      videoEnabled: z.boolean().default(true),
      // The logo never holds the app back longer than this.
      maxMs: z.number().int().min(0).max(6000).default(2500),
      // How long the logo takes to arrive and settle before the app shows.
      logoMs: z.number().int().min(300).max(6000).default(1600),
      // A picture holds its place with a soft shape, then clears from a blur.
      softPictures: z.boolean().default(true),
      // A thank-you shows as sent at once, and is taken back if it did not send.
      optimisticThanks: z.boolean().default(true),
      // A list that did not load counts down and tries again by itself, waiting
      // twice as long each time.
      retryCountdown: z.boolean().default(true),
      // The first wait, in seconds.
      retrySeconds: z.number().int().min(3).max(30).default(5),
    })
    .default({}),
  // Emails inviting businesses that are not on Coverdit yet, sent by an admin.
  outreach: z
    .object({
      enabled: z.boolean().default(true),
      // The fewest days between two emails to the same business.
      minDaysBetween: z.number().int().min(1).max(365).default(14),
      // The most emails one business is ever sent.
      maxEmails: z.number().int().min(1).max(10).default(3),
      // A short word on what Coverdit is for, shown in every invitation.
      mission: z
        .string()
        .trim()
        .max(600)
        .default(
          "Coverdit lets people cover meals, haircuts and other essentials a local business offers, for a neighbor who needs it. You are paid your normal price, and you choose what is offered and when.",
        ),
      // The line an invitation opens with while no neighbor has asked for the
      // business yet. {items} and {business} are filled in for each one. Once
      // neighbors have asked, the line states how many instead.
      opening: z
        .string()
        .trim()
        .min(1)
        .max(200)
        .default(
          "Let community members and non-profits cover {items} at {business}.",
        ),
      // The postal address printed at the foot of each invitation. The law asks
      // for one, so nothing is sent while this is empty.
      postalAddress: z.string().trim().max(200).default(""),
      // Show prospects in the app as "not on Coverdit yet", where a signed-in
      // neighbor can say they would cover something there.
      askNeighbors: z.boolean().default(true),
      // Hold a prospect's first invitation until this many neighbors have asked.
      // 0 sends whenever the admin likes.
      minInterested: z.number().int().min(0).max(1000).default(0),
      // Write again on its own, once a day, to a business an admin has already
      // invited, when the gap has passed and the limit is not reached. Off until
      // an admin chooses it: the first email to anyone is always sent by hand.
      followUps: z.boolean().default(false),
      // The most follow-ups sent on their own in one day.
      followUpsPerDay: z.number().int().min(1).max(25).default(10),
    })
    .default({}),
  // Signing in with an email and a password.
  signIn: z
    .object({
      // "Forgot your password?" on the website: a link by email to choose a new
      // one, only for an account that already has a password.
      passwordResetEnabled: z.boolean().default(true),
      // How long the link works.
      resetMinutes: z.number().int().min(10).max(1440).default(60),
      // The most links one account is sent in a day.
      resetsPerDay: z.number().int().min(1).max(10).default(3),
    })
    .default({}),
  motion: z
    .object({
      enabled: z.boolean().default(true),
      // 1 is the designed speed; 2 takes twice as long.
      speed: z.number().min(0.5).max(2).default(1),
      haptics: z.boolean().default(true),
      // The website's own switch: its pages move, or stay still.
      webEnabled: z.boolean().default(true),
      // How far and how springy things move, in the app and on the website.
      style: z.enum(["calm", "standard", "lively"]).default("standard"),
      // On the website, "Create my account" fills while it is held and acts once
      // full, like the app's delete button. Off, one click is enough.
      holdToCreate: z.boolean().default(true),
      // The app's moments, each with its own switch. A heart fills when a gift
      // is paid or a thank-you is sent.
      heart: z.boolean().default(true),
      // A ticket swells once after a claim, and a pickup time when it is chosen.
      pulse: z.boolean().default(true),
      // A place's page grows into view from the row that opened it.
      grow: z.boolean().default(true),
    })
    .default({}),
});
// How far things move for each style, as a share of the designed distance.
export const MOTION_AMOUNT = { calm: 0.6, standard: 1, lively: 1.4 } as const;
export type MotionStyle = keyof typeof MOTION_AMOUNT;
// What the website is told about movement, with its other settings.
export const SiteMotionSchema = z.object({
  enabled: z.boolean(),
  speed: z.number(),
  style: z.enum(["calm", "standard", "lively"]),
  holdToCreate: z.boolean(),
  softPictures: z.boolean(),
  // How long the Feed page waits before trying again. 0 means it does not.
  retrySeconds: z.number(),
  // Whether the menu offers "Forgot your password?".
  passwordReset: z.boolean(),
});
export type SiteMotion = z.infer<typeof SiteMotionSchema>;
export type AppSettings = z.infer<typeof AppSettingsSchema>;
export const DEFAULT_APP_SETTINGS: AppSettings = AppSettingsSchema.parse({});

// What the app asks for at launch: the settings, and identifiers that are public by
// design. A missing identifier switches off the feature that needs it.
export const AppConfigSchema = z.object({
  settings: AppSettingsSchema,
  stripePublishableKey: z.string().nullable(),
  googleWebClientId: z.string().nullable(),
  googleIosClientId: z.string().nullable(),
  // The brand's logo when an admin has uploaded one, as a path on the API. Null
  // means the picture built into the app.
  brandLogoUrl: z.string().nullable().default(null),
});
export type AppConfig = z.infer<typeof AppConfigSchema>;

// Sign-in. The app sends the signed token it got from Apple or Google, and gets back
// a Coverdit session token to send as "Authorization: Bearer …".
export const PASSWORD_MIN = 8;

export const SignInRequestSchema = z.discriminatedUnion("provider", [
  z.object({
    provider: z.literal("apple"),
    idToken: z.string().min(1).max(5000),
    // Apple's token carries a hash of this value, which ties the token to this attempt.
    nonce: z.string().min(16).max(200),
    // Apple gives the name only the first time, and only to the app.
    name: shortText.optional(),
  }),
  z.object({
    provider: z.literal("google"),
    idToken: z.string().min(1).max(5000),
  }),
  // An email and a password. `create` makes a new account; without it the pair must
  // match an account that already has a password.
  z.object({
    provider: z.literal("password"),
    email,
    password: z.string().min(PASSWORD_MIN).max(200),
    create: z.boolean().default(false),
    name: shortText.optional(),
  }),
]);
export type SignInRequest = z.infer<typeof SignInRequestSchema>;
// What the app sends: `create` may be left out.
export type SignInInput = z.input<typeof SignInRequestSchema>;
export type IdTokenSignIn = Exclude<SignInRequest, { provider: "password" }>;

// What someone does at a business. An admin runs it: the menu, pickup times, the
// team and the money. An employee works the counter: the wall, tickets, the times.
export const BusinessRoleSchema = z.enum(["admin", "employee"]);
export type BusinessRole = z.infer<typeof BusinessRoleSchema>;
// Who the signed-in person is to Coverdit, which decides what the app and the
// website show them. "business" is anyone who manages a wall or has a business
// sign-up waiting; everyone else is a neighbor.
export const PersonaSchema = z.enum(["neighbor", "business"]);
export type Persona = z.infer<typeof PersonaSchema>;

// The name a person chooses to be shown by in public: 3 to 20 letters, numbers
// or underscores, starting with a letter. No two people have the same one,
// whatever the capitals.
export const HANDLE_MIN = 3;
export const HANDLE_MAX = 20;
export const HANDLE_FORMAT = /^[A-Za-z][A-Za-z0-9_]{2,19}$/;
// Names that would pass for Coverdit itself or for nobody in particular.
export const HANDLES_KEPT = [
  "admin",
  "administrator",
  "aneighbor",
  "anonymous",
  "coverdit",
  "covered",
  "coverdit_team",
  "neighbor",
  "official",
  "staff",
  "support",
  "team",
];
export const handleKey = (handle: string) => handle.trim().toLowerCase();

// What a neighbor is here for. It decides which side of the app they see: the
// one for finding and claiming something, or the one for giving. It is the
// person's own choice, changed whenever they like, and never shown to anyone.
export const IntentSchema = z.enum(["need", "give"]);
export type Intent = z.infer<typeof IntentSchema>;

export const AccountSchema = z.object({
  id: z.string().uuid(),
  email: z.string(),
  name: z.string().nullable(),
  persona: PersonaSchema.default("neighbor"),
  // The most this person may do at any business: admin if they are one anywhere.
  businessRole: BusinessRoleSchema.nullable().default(null),
  // Their own choice to be named on their gifts in the feed.
  showInFeed: z.boolean().default(false),
  // The public name they chose, or null for first name and last initial.
  handle: z.string().nullable().default(null),
  // Null until they have been asked.
  intent: IntentSchema.nullable().default(null),
  // Their picture, a photo or a short looping video, or null for initials.
  avatar: AvatarSchema.nullable().default(null),
  // An admin's mark: this person also sees businesses made for testing.
  tester: z.boolean().default(false),
});
export type Account = z.infer<typeof AccountSchema>;

// An admin marking a business as a test, or a person as a tester.
export const TestMarkSchema = z.object({ on: z.boolean() });
export type TestMark = z.infer<typeof TestMarkSchema>;

// A person changing their own choices.
// Either or both. A handle of null goes back to having none.
export const AccountChoicesSchema = z
  .object({
    showInFeed: z.boolean(),
    handle: z.string().trim().regex(HANDLE_FORMAT).nullable(),
    intent: IntentSchema,
  })
  .partial()
  .refine((body) => Object.keys(body).length > 0);
export type AccountChoices = z.infer<typeof AccountChoicesSchema>;

export const SignInResponseSchema = z.object({
  token: z.string(),
  account: AccountSchema,
});
export type SignInResponse = z.infer<typeof SignInResponseSchema>;

// Gifts. The app sends what the giver chose; the API works out the total and Stripe
// charges that. The app shows the API's numbers on the Apple Pay sheet, never its own.
// The fee is not a percent of the gift. The card company takes its percent of
// the whole charge, fee included, plus a fixed amount, so the charge has to be
// large enough that what is left is the gift and the extra: (gift + extra +
// fixed) / (1 - percent), rounded up so it is never a cent short.
export type GiftFee = { percent: number; fixedCents: number };
export const NO_GIFT_FEE: GiftFee = { percent: 0, fixedCents: 0 };
export function giftTotals(
  giftCents: number,
  tipPercent: number,
  fee: GiftFee = NO_GIFT_FEE,
) {
  const tipCents = Math.round((giftCents * tipPercent) / 100);
  const kept = giftCents + tipCents;
  const charged =
    kept > 0 && (fee.percent > 0 || fee.fixedCents > 0)
      ? Math.ceil(
          // Rounded first to a millionth of a cent, so a sum that lands on a
          // whole cent is not pushed up one by the arithmetic.
          Math.round(
            ((kept + fee.fixedCents) / (1 - fee.percent / 100)) * 1e6,
          ) / 1e6,
        )
      : kept;
  const feeCents = charged - kept;
  return {
    giftCents,
    tipCents,
    feeCents,
    totalCents: giftCents + tipCents + feeCents,
  };
}
// The fee a gift is charged. While the fee is the giver's choice, a
// request that says nothing about it is not charged one. While every giver must
// pay it, what the request says makes no difference.
export function giftFee(
  payments: {
    feeEnabled: boolean;
    feePercent: number;
    feeFixedCents: number;
    feeOptional: boolean;
  },
  coverFee: boolean | undefined,
): GiftFee {
  if (!payments.feeEnabled) return NO_GIFT_FEE;
  return coverFee || !payments.feeOptional
    ? { percent: payments.feePercent, fixedCents: payments.feeFixedCents }
    : NO_GIFT_FEE;
}
// The rates in words, such as "2.9% + $0.30".
export const feeRateText = (payments: {
  feePercent: number;
  feeFixedCents: number;
}) =>
  [
    payments.feePercent > 0 ? `${payments.feePercent}%` : "",
    payments.feeFixedCents > 0
      ? `$${(payments.feeFixedCents / 100).toFixed(2)}`
      : "",
  ]
    .filter(Boolean)
    .join(" + ");

export const GIFT_QUANTITY_MAX = 10;
// A city a gift can be given to: one where an approved business is.
export const GiftAreaSchema = z.object({
  city: z.string().trim().min(1).max(100),
  state: z.string().trim().min(1).max(50),
});
export type GiftArea = z.infer<typeof GiftAreaSchema>;
export const GiftCitiesResponseSchema = z.object({
  cities: z.array(GiftAreaSchema),
});
export type GiftCitiesResponse = z.infer<typeof GiftCitiesResponseSchema>;
export const areaText = (area: GiftArea) => `${area.city}, ${area.state}`;
// What a giver is told once a gift not tied to a place has gone through. The
// website says the same in give.js; keep the two in step.
export function giftThanks(name: string | null, area: string | null): string {
  const first = name?.trim().split(/\s+/)[0];
  return `${first ? `Thanks, ${first}.` : "Thank you."} Your gift has been received. We will apply it first come, first served to a person in need${area ? ` in ${area}` : ""}.`;
}
export const CreateGiftRequestSchema = z.object({
  // Made once per attempt, so a retry after a dropped connection is not a second gift.
  requestId: z.string().uuid(),
  giftCents: cents,
  tipPercent: z.number().int().min(0).max(30),
  // Set when the gift covers items on a wall. giftCents is then the price the giver
  // was shown times the quantity, and the API refuses it if the price has changed.
  itemId: z.string().uuid().optional(),
  quantity: z.number().int().min(1).max(GIFT_QUANTITY_MAX).optional(),
  // Whether the giver left the processing fee on.
  coverFee: z.boolean().optional(),
  // For a gift not tied to an item: the city it should help someone in. Left
  // out, it may help someone anywhere.
  area: GiftAreaSchema.optional(),
});
export type CreateGiftRequest = z.infer<typeof CreateGiftRequestSchema>;

export const CreateGiftResponseSchema = z.object({
  giftId: z.string().uuid(),
  clientSecret: z.string(),
  giftCents: cents,
  tipCents: cents,
  feeCents: cents.default(0),
  totalCents: cents,
  // The city the gift was given to, as "City, ST", or null for anywhere.
  area: z.string().nullable().default(null),
});
export type CreateGiftResponse = z.infer<typeof CreateGiftResponseSchema>;

export const GiftSchema = z.object({
  id: z.string().uuid(),
  giftCents: cents,
  tipCents: cents,
  feeCents: cents.default(0),
  status: z.enum(["pending", "paid", "refunded"]),
  createdAt: z.string(),
  // What the gift covered, when it was for items on a wall.
  itemName: z.string().nullable().default(null),
  quantity: z.number().int().min(1).default(1),
  // The city a gift not tied to a place was given to, or null for anywhere.
  area: z.string().nullable().default(null),
  // Thank-yous from whoever picked up what it covered. Never who they are.
  thanks: z.array(z.string()).default([]),
});
export type Gift = z.infer<typeof GiftSchema>;
export const GiftsResponseSchema = z.object({ gifts: z.array(GiftSchema) });
export type GiftsResponse = z.infer<typeof GiftsResponseSchema>;

// ---- Walls

// One kind of thing on a business's wall. `available` is how many are covered and
// waiting to be claimed. A price of 0 means the business gives it for free.
export const WALL_MEDIA_TYPES = {
  "image/jpeg": "photo",
  "image/png": "photo",
  "image/webp": "photo",
  "video/mp4": "video",
  "video/quicktime": "video",
} as const;
export type WallMediaType = keyof typeof WALL_MEDIA_TYPES;
export const WallItemMediaSchema = z.object({
  kind: z.enum(["photo", "video"]),
  url: z.string(),
});
export type WallItemMedia = z.infer<typeof WallItemMediaSchema>;

export const WallItemSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  description: z.string().nullable(),
  priceCents: cents,
  // False when the business has paused it: it can still be claimed while some are
  // waiting, but givers cannot cover more.
  active: z.boolean(),
  available: z.number().int().min(0),
  // Paid for by givers and waiting, but not claimable until the business has
  // its payout account. Not counted in `available`.
  heldForPayout: z.number().int().min(0).default(0),
  // The most of this that givers may cover in one day, on the business's clock,
  // and how many of those are left today. Null when the business set no limit.
  coverLimitPerDay: z.number().int().min(1).nullable().default(null),
  coverLeftToday: z.number().int().min(0).nullable().default(null),
  // A photo or short video of the item, as a path on the API. Null when there is none.
  media: WallItemMediaSchema.nullable().default(null),
});
export type WallItem = z.infer<typeof WallItemSchema>;

// When a business hands covered items over. Each day of the week has its own rule,
// so "weekdays after 2" and "Saturdays only, 9 to 12" are the same shape. No rule at
// all (null) means any time the business is open.
export const PICKUP_DAYS = [
  "mon",
  "tue",
  "wed",
  "thu",
  "fri",
  "sat",
  "sun",
] as const;
export type PickupDay = (typeof PICKUP_DAYS)[number];
// A time of day as minutes after midnight, in steps a person would pick.
const pickupMinute = z.number().int().min(0).max(1439);
export const PickupDayRuleSchema = z
  .object({
    open: z.boolean(),
    // Null `from` is "from opening"; null `to` is "until closing".
    from: pickupMinute.nullable().default(null),
    to: pickupMinute.nullable().default(null),
  })
  .refine((day) => day.from === null || day.to === null || day.from < day.to);
export type PickupDayRule = z.infer<typeof PickupDayRuleSchema>;
export const PickupSchema = z
  .object({
    days: z.object({
      mon: PickupDayRuleSchema,
      tue: PickupDayRuleSchema,
      wed: PickupDayRuleSchema,
      thu: PickupDayRuleSchema,
      fri: PickupDayRuleSchema,
      sat: PickupDayRuleSchema,
      sun: PickupDayRuleSchema,
    }),
    // Anything else a person should know, such as "Ask at the counter".
    note: z.string().trim().max(140).default(""),
    // The business's time zone, taken from the phone or browser that saved the
    // rules, such as "America/Chicago". Empty means the times are shown but a
    // claim is never refused for being outside them.
    timeZone: z.string().trim().max(64).default(""),
  })
  .refine((pickup) => PICKUP_DAYS.some((day) => pickup.days[day].open));
export type Pickup = z.infer<typeof PickupSchema>;

const DAY_NAMES: Record<PickupDay, string> = {
  mon: "Mon",
  tue: "Tue",
  wed: "Wed",
  thu: "Thu",
  fri: "Fri",
  sat: "Sat",
  sun: "Sun",
};
// 870 becomes "2:30 PM".
export function pickupClock(minutes: number): string {
  const hour = Math.floor(minutes / 60);
  const minute = minutes % 60;
  const shown = hour % 12 === 0 ? 12 : hour % 12;
  return `${shown}${minute ? `:${String(minute).padStart(2, "0")}` : ":00"} ${hour < 12 ? "AM" : "PM"}`;
}
// "2pm", "2:30 PM", "14:30" and "1430" all become minutes after midnight.
export function pickupMinutesFrom(typed: string): number | null {
  const match = /^(\d{1,2})(?::?(\d{2}))?\s*([ap])?\.?m?\.?$/i.exec(
    typed.trim(),
  );
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2] ?? 0);
  const half = match[3]?.toLowerCase();
  if (minute > 59) return null;
  if (half) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (half === "p" ? 12 : 0);
  } else if (hour > 23) {
    return null;
  }
  return hour * 60 + minute;
}
function timesText(rule: PickupDayRule): string {
  if (rule.from !== null && rule.to !== null) {
    return `${pickupClock(rule.from)} to ${pickupClock(rule.to)}`;
  }
  if (rule.from !== null) return `after ${pickupClock(rule.from)}`;
  if (rule.to !== null) return `before ${pickupClock(rule.to)}`;
  return "any time we are open";
}
function daysText(days: PickupDay[]): string {
  const key = days.join(",");
  if (days.length === 7) return "Every day";
  if (key === "mon,tue,wed,thu,fri") return "Weekdays";
  if (key === "sat,sun") return "Weekends";
  return days.map((day) => DAY_NAMES[day]).join(", ");
}
// The rules in words, one line for each group of days that share a rule:
// "Weekdays, after 2:00 PM" and "Sat, 9:00 AM to 12:00 PM".
export function pickupLines(pickup: Pickup | null): string[] {
  if (!pickup) return ["Any time we are open"];
  const groups = new Map<string, PickupDay[]>();
  for (const day of PICKUP_DAYS) {
    const rule = pickup.days[day];
    if (!rule.open) continue;
    const key = `${rule.from}-${rule.to}`;
    groups.set(key, [...(groups.get(key) ?? []), day]);
  }
  return [...groups.values()].map((days) => {
    const rule = pickup.days[days[0] as PickupDay];
    return `${daysText(days)}, ${timesText(rule)}`;
  });
}
// Whether the rules allow a pickup at this moment. With no rules, or no time zone
// to read the clock in, the answer is yes.
export function pickupOpenAt(pickup: Pickup | null, when: Date): boolean {
  const here = clockAt(pickup, when);
  if (!here) return true;
  const { rule, now } = here;
  if (!rule.open) return false;
  return (
    (rule.from === null || now >= rule.from) &&
    (rule.to === null || now < rule.to)
  );
}
// When today began on the clock of a time zone such as "America/Chicago". With no
// zone, or one that is not known, the day is counted in UTC.
export function dayStartIn(timeZone: string, when: Date): Date {
  const utc = new Date(when);
  utc.setUTCHours(0, 0, 0, 0);
  if (!timeZone) return utc;
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    }).formatToParts(when);
    const part = (type: string) =>
      Number(parts.find((piece) => piece.type === type)?.value ?? 0);
    const since = part("hour") * 3600 + part("minute") * 60 + part("second");
    return new Date(Math.floor(when.getTime() / 1000) * 1000 - since * 1000);
  } catch {
    return utc;
  }
}
// Today's rule and the minutes since midnight, on the business's own clock. Null
// when there are no rules or no time zone to read the clock in.
function clockAt(
  pickup: Pickup | null,
  when: Date,
): { rule: PickupDayRule; now: number; seconds: number } | null {
  if (!pickup?.timeZone) return null;
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-US", {
      timeZone: pickup.timeZone,
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    }).formatToParts(when);
  } catch {
    return null;
  }
  const part = (type: string) =>
    parts.find((piece) => piece.type === type)?.value ?? "";
  const day = part("weekday").toLowerCase().slice(0, 3) as PickupDay;
  const rule = pickup.days[day];
  if (!rule) return null;
  return {
    rule,
    now: Number(part("hour")) * 60 + Number(part("minute")),
    seconds: Number(part("second")),
  };
}
// When today's pickup ends, for a moment that is inside the rules: the instant,
// and the time on the business's own clock, such as "5:00 PM". Null when pickup
// is closed, or when the business gave no end time for today, so that nothing is
// known about when it shuts.
export function pickupClosesAt(
  pickup: Pickup | null,
  when: Date,
): { at: Date; clock: string } | null {
  const here = clockAt(pickup, when);
  if (!here?.rule.open || here.rule.to === null) return null;
  if (!pickupOpenAt(pickup, when)) return null;
  const left = (here.rule.to - here.now) * 60 - here.seconds;
  return {
    at: new Date(Math.floor(when.getTime() / 1000) * 1000 + left * 1000),
    clock: pickupClock(here.rule.to),
  };
}
// What a wall tells the public about pickup.
export const WallPickupSchema = z.object({
  lines: z.array(z.string()),
  note: z.string().default(""),
  openNow: z.boolean().default(true),
  // When today's pickup ends, if the business gave an end time and pickup is open
  // now: the instant, and the time on the business's clock ("5:00 PM").
  closesAt: z.string().nullable().default(null),
  closesClock: z.string().nullable().default(null),
  // False when it is too close to closing to claim anything more today.
  claimableNow: z.boolean().default(true),
});

// An item on a wall that the business has not priced yet. Nobody can cover or
// claim it; a signed-in neighbor can say they would cover it. `interested` is
// how many have, and `mine` whether whoever is asking is one of them.
export const HopedItemSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  description: z.string().nullable(),
  media: WallItemMediaSchema.nullable().default(null),
  interested: z.number().int().min(0),
  mine: z.boolean(),
});
export type HopedItem = z.infer<typeof HopedItemSchema>;
export const ItemInterestResponseSchema = z.object({
  interested: z.number().int().min(0),
  mine: z.boolean(),
});
export type ItemInterestResponse = z.infer<typeof ItemInterestResponseSchema>;
// "3 people want to cover this", in the words every screen uses. People, since
// someone with no account may ask too.
export const interestText = (count: number) =>
  count === 1
    ? "1 person wants to cover this"
    : `${count} people want to cover this`;

export const WallResponseSchema = z.object({
  merchant: MerchantSchema,
  items: z.array(WallItemSchema),
  // Kept apart from `items`, so an app from before them shows nothing odd.
  hoped: z.array(HopedItemSchema).default([]),
  pickup: WallPickupSchema.default({ lines: [] }),
});
export type WallResponse = z.infer<typeof WallResponseSchema>;

// A claimed item, held for one person until `expiresAt`. They show `code` at the
// counter and the business enters it.
export const TICKET_CODE_LENGTH = 6;
// A ticket's code is also shown as a QR code holding this text, so a business can
// scan it instead of typing. `ticketCodeFrom` reads it back from either.
export const TICKET_QR_PREFIX = "COVERDIT:";
export function ticketCodeFrom(scanned: string): string | null {
  const match = /^(?:COVERDIT:)?([A-Z0-9]{6})$/i.exec(scanned.trim());
  return match?.[1] ? match[1].toUpperCase() : null;
}
// Someone claiming without an account sends a long random value they made up once
// and keep on their phone or in their browser, in this header.
export const GUEST_HEADER = "x-coverdit-guest";
// Whether a business confirms each pickup itself ("manual") or every claim
// inside its pickup times is confirmed at once ("auto").
export const ApprovalModeSchema = z.enum(["auto", "manual"]);
export type ApprovalMode = z.infer<typeof ApprovalModeSchema>;
export const ApprovalStateSchema = z.enum(["confirmed", "pending", "offer"]);
export type ApprovalState = z.infer<typeof ApprovalStateSchema>;
// A change the business suggests: another time, or another item.
export const PickupOfferSchema = z.object({
  pickupAt: z.string().nullable(),
  itemName: z.string().nullable(),
});
export type PickupOffer = z.infer<typeof PickupOfferSchema>;

export const TicketSchema = z.object({
  id: z.string().uuid(),
  code: z.string(),
  itemName: z.string(),
  merchantId: z.string().uuid(),
  merchantName: z.string(),
  address: z.string(),
  city: z.string(),
  state: z.string(),
  postalCode: z.string(),
  expiresAt: z.string(),
  // Shown above the code so the counter can see at a glance it is theirs.
  logoUrl: z.string().nullable().default(null),
  // What the business calls this location, like "12", when it said.
  storeNumber: z.string().nullable().default(null),
  // When the person said they will collect it, and the latest time they may
  // choose. `pickupUntil` is null when they cannot choose a time.
  pickupAt: z.string().nullable().default(null),
  pickupUntil: z.string().nullable().default(null),
  // Where the pickup stands with a business that confirms each one itself:
  // waiting for it, confirmed, or the business has suggested a change.
  approval: ApprovalStateSchema.default("confirmed"),
  offer: PickupOfferSchema.nullable().default(null),
  // Set when the person accepted another item: what they first claimed.
  insteadOf: z.string().nullable().default(null),
});
export type Ticket = z.infer<typeof TicketSchema>;
// What a business answers a claim with.
export const HoldResponseSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("approve") }),
  z.object({
    action: z.literal("time"),
    pickupAt: z.string().datetime({ offset: true }),
  }),
  z.object({ action: z.literal("item"), itemId: z.string().uuid() }),
]);
export type HoldResponse = z.infer<typeof HoldResponseSchema>;
export const ApprovalModeInputSchema = z.object({ mode: ApprovalModeSchema });
export const PickupTimeInputSchema = z.object({
  pickupAt: z.string().datetime({ offset: true }),
});
export type PickupTimeInput = z.infer<typeof PickupTimeInputSchema>;

// The thank-yous someone who picked an item up can send. Ready-made, so that
// nothing a stranger typed reaches a giver or a business.
export const THANKS = {
  thank_you: "Thank you.",
  made_my_day: "This made my day.",
  means_a_lot: "This means a lot to me and my family.",
  pay_forward: "I will pay it forward when I can.",
} as const;
export const ThanksKeySchema = z.enum([
  "thank_you",
  "made_my_day",
  "means_a_lot",
  "pay_forward",
]);
export type ThanksKey = z.infer<typeof ThanksKeySchema>;
export const thanksText = (key: string): string | null =>
  (THANKS as Record<string, string>)[key] ?? null;
export const ThanksInputSchema = z.object({
  to: z.enum(["business", "giver"]),
  message: ThanksKeySchema,
});
export type ThanksInput = z.infer<typeof ThanksInputSchema>;
// Something the person picked up lately, and whether they have said thank you.
export const PickedUpSchema = z.object({
  id: z.string().uuid(),
  itemName: z.string(),
  merchantName: z.string(),
  handedAt: z.string(),
  // Whether a giver covered it, so there is someone to thank.
  hasGiver: z.boolean(),
  thanked: z.object({
    business: ThanksKeySchema.nullable(),
    giver: ThanksKeySchema.nullable(),
  }),
});
export type PickedUp = z.infer<typeof PickedUpSchema>;
export const PickedUpResponseSchema = z.object({
  pickedUp: z.array(PickedUpSchema),
});
export type PickedUpResponse = z.infer<typeof PickedUpResponseSchema>;
export const TicketsResponseSchema = z.object({
  tickets: z.array(TicketSchema),
});
export type TicketsResponse = z.infer<typeof TicketsResponseSchema>;

// What a business sends to add or change an item. The API also checks the price
// against the admin's limit.
export const COVER_LIMIT_MAX = 500;
export const WallItemInputSchema = z.object({
  name: z.string().trim().min(1).max(60),
  description: z.string().trim().max(140).optional(),
  priceCents: cents.max(PAYMENT_CEILING_CENTS),
  active: z.boolean().default(true),
  // The most that givers may cover in a day; null for no limit. Left out by an
  // app or page from before limits, which then changes nothing.
  coverLimitPerDay: z
    .number()
    .int()
    .min(1)
    .max(COVER_LIMIT_MAX)
    .nullable()
    .optional(),
});
export type WallItemInput = z.infer<typeof WallItemInputSchema>;
// What adding an item answers with, so a photo or video can be sent for it next.
export const WallItemCreatedSchema = z.object({ id: z.string().uuid() });

// How many of an item the business itself is putting up, free to the person.
export const WallStockInputSchema = z.object({
  count: z.number().int().min(0).max(500),
});
// What a business calls one of its locations, like "12" or "Main St".
export const STORE_NUMBER_MAX = 24;
export const StoreNumberInputSchema = z.object({
  storeNumber: z.string().trim().max(STORE_NUMBER_MAX).nullable(),
});
export type StoreNumberInput = z.infer<typeof StoreNumberInputSchema>;
// A bare number reads better with the word in front: "12" is "Store 12".
export const storeLabel = (storeNumber: string | null | undefined) => {
  const text = storeNumber?.trim();
  if (!text) return null;
  return /^#?\d+$/.test(text) ? `Store ${text.replace("#", "")}` : text;
};

export const RedeemTicketInputSchema = z.object({
  code: z.string().trim().toUpperCase().min(4).max(12),
});
export const RedeemTicketResponseSchema = z.object({ itemName: z.string() });

// An item as the business that owns it sees it.
// An item an admin sets up for a business: a name and a few words. The business
// gives it a price.
export const AdminItemInputSchema = z.object({
  name: z.string().trim().min(1).max(60),
  description: z.string().trim().max(140).optional(),
});
export type AdminItemInput = z.infer<typeof AdminItemInputSchema>;
// A business's items as an admin sees them. `pricePending` is one the admin set
// up that the business has not priced yet; only those can the admin change.
export const AdminItemSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  description: z.string().nullable(),
  priceCents: cents,
  pricePending: z.boolean(),
  // How many neighbors said they would cover it.
  interested: z.number().int().min(0).default(0),
  active: z.boolean(),
  // A path under /admin/api that needs the admin's sign-in.
  media: WallItemMediaSchema.nullable(),
});
export const AdminItemsResponseSchema = z.object({
  items: z.array(AdminItemSchema),
  maxItems: z.number().int(),
});
export type AdminItemsResponse = z.infer<typeof AdminItemsResponseSchema>;

export const ManagedItemSchema = WallItemSchema.extend({
  // Coverdit set this item up and the business has not given it a price yet.
  pricePending: z.boolean().default(false),
  // How many neighbors said they would cover it while it had no price.
  interested: z.number().int().min(0).default(0),
  // Of those waiting, how many the business put up itself.
  ownStock: z.number().int().min(0),
  held: z.number().int().min(0),
  redeemed: z.number().int().min(0),
});
export type ManagedItem = z.infer<typeof ManagedItemSchema>;
// The first steps for a business, in order. Which ones a business gets depends on
// what it is: a group that gives for free puts items up itself, and has no "paid".
export const CHECKLIST_STEPS = [
  "approved",
  "first_item",
  "item_photo",
  "own_stock",
  "first_handover",
] as const;
export const ChecklistStepSchema = z.object({
  id: z.enum(CHECKLIST_STEPS),
  done: z.boolean(),
});
export type ChecklistStep = z.infer<typeof ChecklistStepSchema>;

// A business the person signed up from the app that an admin has not approved yet.
export const PendingBusinessSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  // The business's own logo, for its managers only: a path on the API that needs
  // the session. Null when it has none.
  logoUrl: z.string().nullable().default(null),
});
export type PendingBusiness = z.infer<typeof PendingBusinessSchema>;

// What the signed-in person may do at one business. Worked out by the API from
// their role and the admin's settings; the app only hides what is false, and the
// API refuses it too.
export const WallPermissionsSchema = z.object({
  // Add, change, switch on or off and remove menu items and their photos.
  items: z.boolean().default(true),
  // Put the business's own items on the wall and take them down.
  stock: z.boolean().default(true),
  // Change when items are handed over. Everyone may see the times.
  pickup: z.boolean().default(true),
  logo: z.boolean().default(true),
  // See and change who works here.
  team: z.boolean().default(true),
  // See what neighbors have paid for, and the account that is paid out to.
  payments: z.boolean().default(true),
});
export type WallPermissions = z.infer<typeof WallPermissionsSchema>;

// Who claimed an item, as the business sees it. Null name and email is a
// guest, who has no account.
export const ClaimerSchema = z.object({
  name: z.string().nullable(),
  email: z.string().nullable(),
});
export type Claimer = z.infer<typeof ClaimerSchema>;

export const ManagedWallSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  role: BusinessRoleSchema.default("admin"),
  can: WallPermissionsSchema.default({}),
  kind: OrganizationTypeSchema.default("one_location"),
  // Empty when an admin has switched the list off.
  checklist: z.array(ChecklistStepSchema).default([]),
  // Covered items nobody can claim until this business has a payout account.
  heldForPayout: z.number().int().min(0).default(0),
  logoUrl: z.string().nullable().default(null),
  storeNumber: z.string().nullable().default(null),
  // On the map and open to the public. False while waiting for approval or hidden.
  live: z.boolean(),
  items: z.array(ManagedItemSchema),
  // When it hands items over. Null is any time it is open.
  pickup: PickupSchema.nullable().default(null),
  // Items being held for someone right now: when each was claimed, when its
  // ticket runs out, and who claimed it when they were signed in and Coverdit
  // lets a business see that.
  holds: z.array(
    z.object({
      id: z.string().uuid(),
      itemName: z.string(),
      // The item they are collecting, for its photo. Null from an older API.
      itemId: z.string().uuid().nullable().default(null),
      expiresAt: z.string(),
      claimedAt: z.string().nullable().default(null),
      // When the person said they will collect it, when they said.
      pickupAt: z.string().nullable().default(null),
      claimer: ClaimerSchema.nullable().default(null),
      approval: ApprovalStateSchema.default("confirmed"),
      offer: PickupOfferSchema.nullable().default(null),
      insteadOf: z.string().nullable().default(null),
      // The latest time the business may suggest for this one.
      offerUntil: z.string().nullable().default(null),
    }),
  ),
  // Whether it confirms each pickup itself, and whether it may choose to.
  approval: ApprovalModeSchema.default("auto"),
  approvalAllowed: z.boolean().default(false),
  // The latest items handed over, newest first.
  handedOver: z
    .array(
      z.object({
        id: z.string().uuid(),
        itemName: z.string(),
        claimedAt: z.string().nullable(),
        handedAt: z.string(),
        claimer: ClaimerSchema.nullable(),
        // The thank-you whoever picked it up sent the business, if any.
        thanks: z.string().nullable().default(null),
      }),
    )
    .default([]),
});
export type ManagedWall = z.infer<typeof ManagedWallSchema>;
export const ManagedWallsResponseSchema = z.object({
  walls: z.array(ManagedWallSchema),
  pending: z.array(PendingBusinessSchema).default([]),
});
export type ManagedWallsResponse = z.infer<typeof ManagedWallsResponseSchema>;

// The people who work at a business, as its admins see them.
export const StaffMemberSchema = z.object({
  userId: z.string().uuid(),
  email: z.string(),
  name: z.string().nullable(),
  role: BusinessRoleSchema,
  // The person looking at the list.
  you: z.boolean(),
});
export type StaffMember = z.infer<typeof StaffMemberSchema>;
export const StaffInviteSchema = z.object({
  id: z.string().uuid(),
  email: z.string(),
  role: BusinessRoleSchema,
  expiresAt: z.string(),
});
export type StaffInvite = z.infer<typeof StaffInviteSchema>;
export const StaffResponseSchema = z.object({
  members: z.array(StaffMemberSchema),
  invites: z.array(StaffInviteSchema),
});
export type StaffResponse = z.infer<typeof StaffResponseSchema>;
// Adding someone to the team. A person with no account yet is emailed a one-time
// code to set up their sign-in.
export const StaffAddInputSchema = z.object({
  email: newEmail,
  role: BusinessRoleSchema.default("employee"),
});
export type StaffAddInput = z.input<typeof StaffAddInputSchema>;
export const StaffAddResponseSchema = StaffResponseSchema.extend({
  // "added": they had an account and can work here now. "invited": a code was
  // emailed. "invite_not_sent": the invitation exists but the email failed.
  outcome: z.enum(["added", "invited", "invite_not_sent"]),
});
export type StaffAddResponse = z.infer<typeof StaffAddResponseSchema>;
export const StaffRoleInputSchema = z.object({ role: BusinessRoleSchema });

// The money side of a wall. Amounts are the menu price of each item a neighbor
// paid for; items the business put up itself are not money and are left out.
// How a person is named to people who do not know them: the first name and
// the first letter of the last, such as "Rosa D.". Never the email.
export function shortName(name: string | null | undefined): string | null {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  const first = parts[0];
  if (!first) return null;
  const last = parts.length > 1 ? parts[parts.length - 1] : undefined;
  const given = first.charAt(0).toUpperCase() + first.slice(1);
  return last ? `${given} ${last.charAt(0).toUpperCase()}.` : given;
}

// The line said of anyone who covers something: "Rosa D. CoverdIt". The same
// shape is used for a place: "Atlanta CoverdIt".
export const coverdIt = (who: string | null | undefined) =>
  `${who || "A neighbor"} CoverdIt`;

// The letters in a person's round picture, from a short name: "Rosa D." is
// "RD".
export const initialsOf = (name: string) =>
  name
    .split(/\s+/)
    .map((part) => part.charAt(0).toUpperCase())
    .filter((letter) => /[A-Z0-9]/.test(letter))
    .slice(0, 2)
    .join("");

// The feed: who covered what and where, newest first. Never an amount or an
// email. A giver who did not choose to be named is null: "a neighbor".
export const FeedEntrySchema = z.object({
  id: z.string().uuid(),
  name: z.string().nullable(),
  initials: z.string().nullable(),
  // Their picture, only ever with their name.
  avatar: AvatarSchema.nullable().default(null),
  // "2 × Soup" for a covered item; null for a gift of money.
  item: z.string().nullable(),
  placeId: z.string().uuid().nullable(),
  placeName: z.string().nullable(),
  // "City, ST", or null for a gift of money for anywhere.
  area: z.string().nullable(),
  at: z.string(),
});
export type FeedEntry = z.infer<typeof FeedEntrySchema>;
export const FeedResponseSchema = z.object({
  // The cities with something in the feed, to filter by.
  areas: z.array(z.string()),
  entries: z.array(FeedEntrySchema),
});
export type FeedResponse = z.infer<typeof FeedResponseSchema>;

// The words for one line of the feed, after the "Name CoverdIt" heading.
export function feedLine(entry: FeedEntry): string {
  if (entry.item && entry.placeName) {
    return `${entry.item} at ${entry.placeName}${entry.area ? `, ${entry.area}` : ""}`;
  }
  return entry.area
    ? `A gift to help someone in ${entry.area}`
    : "A gift to help someone, anywhere";
}

// What a business is told about the giver who covered an item, so it can see
// the gift is from a real person who gives: never an email or a full name.
export const GiverSchema = z.object({
  name: z.string().nullable(),
  // Their public name too, when they chose one.
  handle: z.string().nullable().default(null),
  avatar: AvatarSchema.nullable().default(null),
  // When their account was made.
  since: z.string(),
  // Paid gifts so far, and the businesses they have covered items at.
  gifts: z.number().int().min(0),
  places: z.array(z.string()),
  placeCount: z.number().int().min(0),
});
export type Giver = z.infer<typeof GiverSchema>;

export const WallPaymentSchema = z.object({
  id: z.string().uuid(),
  itemName: z.string(),
  amountCents: z.number().int().min(0),
  // "waiting" on the wall, "held" for someone, "handed_over", or "paid_out"
  // once the money for it has been sent to the business.
  status: z.enum(["waiting", "held", "handed_over", "paid_out"]),
  // When it was paid for, or handed over once it has been.
  at: z.string(),
  // Who covered it, while Coverdit lets a business see that. Null for a giver
  // whose account is gone.
  giver: GiverSchema.nullable().default(null),
});
export type WallPayment = z.infer<typeof WallPaymentSchema>;
export const PayoutAccountSchema = z.object({
  // "not_available": Coverdit has not switched payouts on yet. "not_set_up": the
  // business has no payout account. "pending": Stripe is checking it. "ready".
  status: z.enum(["not_available", "not_set_up", "pending", "ready"]),
  // Where Stripe sends the money, as much as is safe to show: the bank's name,
  // the last four digits, and the account holder's name with most of it hidden.
  // Null until the business has given Stripe an account.
  bank: z
    .object({
      name: z.string().nullable(),
      last4: z.string(),
      holder: z.string().nullable(),
    })
    .nullable()
    .default(null),
  // Whether this person may disconnect the account from here.
  canDisconnect: z.boolean().default(false),
});
export type PayoutAccount = z.infer<typeof PayoutAccountSchema>;
export const WallPaymentsResponseSchema = z.object({
  account: PayoutAccountSchema,
  // Paid for by neighbors, by what has become of it.
  handedOverCents: z.number().int().min(0),
  waitingCents: z.number().int().min(0),
  // Sent to the business's bank so far.
  paidOutCents: z.number().int().min(0),
  recent: z.array(WallPaymentSchema),
});
export type WallPaymentsResponse = z.infer<typeof WallPaymentsResponseSchema>;
// Where the business goes to set up or change its payout account.
export const PayoutLinkResponseSchema = z.object({ url: z.string().url() });
export type PayoutLinkResponse = z.infer<typeof PayoutLinkResponseSchema>;

// An admin naming the app account that may manage a business's wall.
// When no account has that email yet, the person is invited instead: they get a
// one-time code by email, or with `showCode` the admin is shown the code to pass
// on by phone or in person.
export const WallManagerInputSchema = z.object({
  email: newEmail,
  showCode: z.boolean().default(false),
  // What the person will be at the business.
  role: BusinessRoleSchema.default("admin"),
});
// An admin of Coverdit changing what someone is at a business.
export const WallManagerRoleInputSchema = z.object({
  role: BusinessRoleSchema,
});
// What an admin sends to correct the address on a sign-up that was mistyped.
export const SignupEmailInputSchema = z.object({ email: newEmail });
// What an admin sends to send a business its getting-started email again. With
// `showCode` nothing is emailed: a new code is made and shown to the admin.
export const OnboardingEmailInputSchema = z.object({
  showCode: z.boolean().default(false),
});
export const INVITE_CODE_LENGTH = 8;
// An invitation still waiting to be used.
export const WallInviteSchema = z.object({
  id: z.string().uuid(),
  email: z.string(),
  role: BusinessRoleSchema.default("admin"),
  expiresAt: z.string(),
});
export type WallInvite = z.infer<typeof WallInviteSchema>;
// What the invited person sends to set up their sign-in.
export const RedeemInviteRequestSchema = z.object({
  email,
  code: z.string().trim().min(INVITE_CODE_LENGTH).max(20),
  password: z.string().min(PASSWORD_MIN).max(200),
});
export type RedeemInviteRequest = z.infer<typeof RedeemInviteRequestSchema>;
// Asking for a link to choose a new password, and using it.
export const ForgotPasswordRequestSchema = z.object({ email });
export const ResetPasswordRequestSchema = z.object({
  token: z.string().min(20).max(200),
  password: z.string().min(PASSWORD_MIN).max(200),
});
export const resetLink = (token: string) =>
  `https://coverdit.org/reset?t=${encodeURIComponent(token)}`;
export const WallManagerSchema = z.object({
  userId: z.string().uuid(),
  email: z.string(),
  name: z.string().nullable(),
  role: BusinessRoleSchema.default("admin"),
  // True when Apple or Google vouches for the email. An account made with only a
  // password could have been made by anyone who typed that address.
  emailChecked: z.boolean(),
});
export type WallManager = z.infer<typeof WallManagerSchema>;

// ---- Reaching businesses that are not on Coverdit yet ----

// A business an admin wants to invite. `items` is what neighbors would cover
// there, in the admin's words: "coffee and breakfast sandwiches".
export const ProspectInputSchema = z.object({
  organizationName: z.string().trim().min(1).max(120),
  email: newEmail,
  website: z.string().trim().max(200).default(""),
  items: z.string().trim().min(1).max(200),
  phone: z.string().trim().max(32).default(""),
  contactName: z.string().trim().max(80).default(""),
  // When an admin adds a business a person suggested: which suggestion, so
  // that person is kept as the referrer.
  suggestionId: z.string().uuid().optional(),
});

// A business a signed-in person tells us about. Only the name is needed; the
// rest is whatever they know.
export const SuggestBusinessRequestSchema = z.object({
  businessName: z.string().trim().min(1).max(120),
  website: z.string().trim().max(200).default(""),
  contact: z.string().trim().max(200).default(""),
  note: z.string().trim().max(300).default(""),
  address: z.string().trim().max(200).default(""),
});
// What a business is told in three short lines, on the card a person shows its
// staff and in the email. An owner has no time to read more.
export const INVITE_POINTS = [
  "Givers prepay for items on your menu.",
  "A neighbor picks one up with a code.",
  "You are paid for every item. It is free to join.",
] as const;
// The sign-up, marked with the suggestion it came from.
export const inviteLink = (suggestionId: string) =>
  `https://coverdit.org/signup?ref=${suggestionId}`;
export const SuggestBusinessResponseSchema = z.object({
  ok: z.literal(true),
  id: z.string().uuid(),
  link: z.string(),
  // Whether the link can be emailed to an address the business gives.
  canEmail: z.boolean().default(false),
});
export type SuggestBusinessResponse = z.infer<
  typeof SuggestBusinessResponseSchema
>;
export const InviteEmailRequestSchema = z.object({ email: newEmail });
export type InviteEmailRequest = z.infer<typeof InviteEmailRequestSchema>;
export type SuggestBusinessRequest = z.input<
  typeof SuggestBusinessRequestSchema
>;
// A suggestion as an admin sees it, with who sent it.
export const AdminSuggestionSchema = z.object({
  id: z.string().uuid(),
  businessName: z.string(),
  website: z.string(),
  contact: z.string(),
  note: z.string(),
  address: z.string().default(""),
  // The address the sign-up link was emailed to, and whether a business has
  // signed up from this suggestion's link.
  inviteEmail: z.string().nullable().default(null),
  signedUp: z.boolean().default(false),
  // Null once the person's account has been deleted.
  referrerName: z.string().nullable(),
  referrerEmail: z.string().nullable(),
  createdAt: z.string(),
});
export type AdminSuggestion = z.infer<typeof AdminSuggestionSchema>;
export type ProspectInput = z.infer<typeof ProspectInputSchema>;

// Who an invitation goes to: a prospect an admin added, or a business that
// signed up and is not approved yet.
export const OutreachTargetSchema = z.object({
  kind: z.enum(["prospect", "signup"]),
  id: z.string().uuid(),
});
export type OutreachTarget = z.infer<typeof OutreachTargetSchema>;
export const OUTREACH_SEND_MAX = 50;
export const OutreachSendInputSchema = z.object({
  targets: z.array(OutreachTargetSchema).min(1).max(OUTREACH_SEND_MAX),
});

// Why one could not be emailed: "waiting" has too few neighbors asking yet,
// "opted_out" asked not to hear from us, "too_soon"
// was emailed within the gap, "limit" has had every email it may get, "approved"
// is already a partner, "failed" the email service refused it.
export const OutreachRefusalSchema = z.enum([
  "not_found",
  "opted_out",
  "too_soon",
  "limit",
  "waiting",
  "approved",
  "failed",
]);
export type OutreachRefusal = z.infer<typeof OutreachRefusalSchema>;

export const OutreachRowSchema = z.object({
  kind: z.enum(["prospect", "signup"]),
  id: z.string().uuid(),
  organizationName: z.string(),
  email: z.string(),
  website: z.string(),
  items: z.string(),
  phone: z.string(),
  contactName: z.string(),
  // Where it stands: a prospect is "not_started", or "applied" / "approved" once
  // a business with the same address has signed up.
  stage: z.enum(["not_started", "applied", "approved"]),
  // How many neighbors said in the app that they would cover something there.
  interested: z.number().int(),
  // The prospect's own logo, shown beside Coverdit's in its invitation.
  logoUrl: z.string().nullable(),
  // The person who suggested this business in the app, when one did.
  referrer: z.string().nullable().default(null),
  emailsSent: z.number().int(),
  lastSentAt: z.string().nullable(),
  optedOut: z.boolean(),
  // Null when it may be emailed now.
  blocked: OutreachRefusalSchema.nullable(),
});
export type OutreachRow = z.infer<typeof OutreachRowSchema>;

export const UnsubscribeInputSchema = z.object({
  token: z.string().trim().min(20).max(100),
});

// A business that is not on Coverdit yet, as the app shows it: only its name and
// what neighbors might cover there. `mine` is whether this person has asked.
export const WantedPlaceSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  items: z.string(),
  interested: z.number().int().min(0),
  mine: z.boolean(),
});
export type WantedPlace = z.infer<typeof WantedPlaceSchema>;
export const WantedPlacesResponseSchema = z.object({
  places: z.array(WantedPlaceSchema),
});
export type WantedPlacesResponse = z.infer<typeof WantedPlacesResponseSchema>;

// Where the admin's list of businesses to invite stands, stage by stage.
// `converted` are the ones that signed up after being emailed.
export const OutreachFunnelSchema = z.object({
  listed: z.number().int(),
  emailed: z.number().int(),
  applied: z.number().int(),
  approved: z.number().int(),
  converted: z.number().int(),
  optedOut: z.number().int(),
  interested: z.number().int(),
  // Already emailed, and may be written to again now.
  followUpDue: z.number().int(),
});
export type OutreachFunnel = z.infer<typeof OutreachFunnelSchema>;

// Where on the web a prospect's logo is, for the server to fetch and keep.
export const ProspectLogoLinkSchema = z.object({
  url: z.string().trim().min(1).max(500),
});
