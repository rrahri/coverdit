import type { AdminSignup } from "@coverdit/shared";

// The same words as the admin website (apps/web/public/admin/admin.js), which is plain
// JavaScript and cannot import from here. Change both.
export const KIND: Record<AdminSignup["kind"], string> = {
  organization: "Business or group",
  donor: "Giver",
  user: "Needs something",
};
export const ORG_TYPE: Record<string, string> = {
  one_location: "One location",
  many_locations: "Many locations",
  gives_for_free: "Gives things for free",
};
export const CATEGORY: Record<string, string> = {
  grocery: "Grocery store",
  restaurant: "Restaurant",
  cafe: "Cafe or bakery",
  barber_salon: "Barber or salon",
  clothing: "Clothing",
  pharmacy: "Pharmacy",
  laundry: "Laundry",
  transit: "Transit or rides",
  pantry: "Food pantry",
  shelter: "Shelter or services",
  other: "Something else",
};
export const ACTIONS: Record<string, string> = {
  admin_account_created: "set up their admin account",
  admin_signed_in: "signed in",
  admin_locked_out: "was locked out after five wrong passwords",
  signup_approved: "approved",
  signup_approval_removed: "removed approval from",
  site_settings_changed: "changed the website settings",
  app_settings_changed: "changed the mobile app settings",
  map_shown: "put back on the map",
  map_hidden: "hid from the map",
  map_pin_moved: "moved the map pin for",
  map_pin_found: "looked up the address of",
};

export const isOrg = (s: AdminSignup) => s.kind === "organization";
export const hasPin = (s: AdminSignup) =>
  s.latitude !== null && s.longitude !== null;
export const title = (s: AdminSignup) =>
  s.organizationName ?? s.name ?? s.email;

export const FILTERS = [
  { value: "all", label: "All", test: () => true },
  {
    value: "waiting",
    label: "Waiting",
    test: (s: AdminSignup) => isOrg(s) && !s.approvedAt,
  },
  { value: "organization", label: "Businesses and groups", test: isOrg },
  {
    value: "nopin",
    label: "No pin",
    test: (s: AdminSignup) => isOrg(s) && Boolean(s.address) && !hasPin(s),
  },
  {
    value: "atlanta",
    label: "From Atlanta page",
    test: (s: AdminSignup) => s.source === "atlanta",
  },
  {
    value: "donor",
    label: "Givers",
    test: (s: AdminSignup) => s.kind === "donor",
  },
  {
    value: "user",
    label: "Need something",
    test: (s: AdminSignup) => s.kind === "user",
  },
] as const;
export type Filter = (typeof FILTERS)[number]["value"];

export type Tone = "plain" | "good" | "waiting";
// Approval and map, the two things an admin acts on.
export function statusTags(s: AdminSignup): { text: string; tone: Tone }[] {
  if (!isOrg(s)) return [];
  const tags: { text: string; tone: Tone }[] = [
    s.approvedAt
      ? { text: "Approved", tone: "good" }
      : { text: "Waiting for approval", tone: "waiting" },
  ];
  if (s.address) {
    tags.push(
      !hasPin(s)
        ? { text: "No pin yet", tone: "waiting" }
        : !s.showOnMap
          ? { text: "Hidden from map", tone: "plain" }
          : s.approvedAt
            ? { text: "On the map", tone: "good" }
            : { text: "Pin ready", tone: "plain" },
    );
  }
  return tags;
}

export const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
