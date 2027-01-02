import {
  type Account,
  type AccountChoices,
  type AppConfig,
  DEFAULT_APP_SETTINGS,
  type Gift,
  type ManagedWall,
  type Merchant,
  type PickedUp,
  type ThanksInput,
  type Ticket,
  type WallItem,
  inviteLink,
} from "@coverdit/shared";

// Sample places and items, shown in place of the real ones while taking App Store
// screenshots. On only when the app is started with EXPO_PUBLIC_DEMO=1, which no
// store or update build sets. Nothing here is sent to or read from the API, and
// every place is made up. See docs/store-assets.md.
export const DEMO = process.env.EXPO_PUBLIC_DEMO === "1";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const soon = (minutes: number) =>
  new Date(Date.now() + minutes * 60_000).toISOString();

const place = (
  n: number,
  name: string,
  category: string,
  address: string,
  postalCode: string,
  latitude: number,
  longitude: number,
  description: string,
  available: number,
  givesForFree = false,
): Merchant => ({
  id: id(n),
  name,
  category,
  categoryOther: null,
  givesForFree,
  address,
  city: "Atlanta",
  state: "GA",
  postalCode,
  latitude,
  longitude,
  website: null,
  description,
  logoUrl: null,
  available,
  openNow: true,
  test: false,
});

const merchants: Merchant[] = [
  place(
    1,
    "Sunrise Corner Cafe",
    "cafe",
    "214 Edgewood Ave SE",
    "30303",
    33.7541,
    -84.3806,
    "Coffee, breakfast plates and a warm seat.",
    9,
  ),
  place(
    2,
    "Auntie Mae's Kitchen",
    "restaurant",
    "580 Auburn Ave NE",
    "30312",
    33.7556,
    -84.3683,
    "Home cooking, made fresh every day.",
    6,
  ),
  place(
    3,
    "Westside Community Pantry",
    "pantry",
    "931 Joseph E Boone Blvd NW",
    "30314",
    33.7637,
    -84.4172,
    "Fresh produce and pantry boxes.",
    12,
    true,
  ),
  place(
    4,
    "Golden Crust Bakery",
    "bakery",
    "1042 Ralph D Abernathy Blvd SW",
    "30310",
    33.7381,
    -84.4226,
    "Bread and pastries baked each morning.",
    4,
  ),
  place(
    5,
    "Peachtree Fresh Market",
    "grocery",
    "377 Moreland Ave NE",
    "30307",
    33.7645,
    -84.3492,
    "A neighborhood grocery.",
    7,
  ),
  place(
    6,
    "Southside Soup Stop",
    "restaurant",
    "1870 Lakewood Ave SE",
    "30315",
    33.7043,
    -84.3804,
    "Soup, sandwiches and sweet tea.",
    0,
  ),
];

const item = (
  n: number,
  name: string,
  description: string,
  priceCents: number,
  available: number,
): WallItem => ({
  id: id(n),
  name,
  description,
  priceCents,
  active: true,
  available,
  heldForPayout: 0,
  coverLimitPerDay: null,
  coverLeftToday: null,
  // Photos for the screenshots go here once there are some to use.
  media: null,
});

const menus: Record<string, WallItem[]> = {
  [id(1)]: [
    item(101, "Breakfast plate", "Eggs, grits, toast and fruit.", 850, 4),
    item(102, "Hot coffee", "Any size.", 300, 3),
    item(103, "Grilled cheese and soup", "With a cup of tomato soup.", 700, 2),
  ],
  [id(2)]: [
    item(201, "Meat and two sides", "Today's plate with cornbread.", 1200, 3),
    item(202, "Vegetable plate", "Three sides and cornbread.", 900, 3),
  ],
  [id(3)]: [
    item(301, "Produce box", "A week of fresh vegetables.", 0, 8),
    item(302, "Pantry box", "Rice, beans, pasta and canned goods.", 0, 4),
  ],
  [id(4)]: [
    item(401, "Loaf of bread", "Baked this morning.", 500, 2),
    item(402, "Pastry and coffee", "Your pick from the case.", 600, 2),
  ],
  [id(5)]: [
    item(501, "Grocery bag", "Milk, eggs, bread and fruit.", 1500, 4),
    item(502, "Baby essentials", "Diapers and wipes.", 2000, 3),
  ],
  [id(6)]: [item(601, "Bowl of soup", "With a roll.", 600, 0)],
};

const account: Account = {
  id: id(900),
  email: "ava@example.org",
  name: "Ava",
  persona: "neighbor",
  intent: null,
  showInFeed: true,
  handle: null,
  avatar: null,
  tester: false,
  businessRole: null,
};
const staff = {
  members: [
    {
      userId: id(900),
      email: "ava@example.org",
      name: "Ava",
      role: "admin" as const,
      you: true,
    },
    {
      userId: id(901),
      email: "sam@example.org",
      name: "Sam",
      role: "employee" as const,
      you: false,
    },
  ],
  invites: [],
};

let tickets: Ticket[] = [];
let pickedUp: PickedUp[] = [
  {
    id: id(860),
    itemName: "Bowl of soup",
    merchantName: "Sunrise Diner",
    handedAt: soon(-60 * 20),
    hasGiver: true,
    thanked: { business: null, giver: null },
  },
];
const ticketFor = (itemId: string): Ticket => {
  const shop =
    merchants.find((m) => menus[m.id]?.some((i) => i.id === itemId)) ??
    (merchants[0] as Merchant);
  const chosen = menus[shop.id]?.find((i) => i.id === itemId);
  return {
    id: id(800 + tickets.length),
    code: "K7M4PX",
    itemName: chosen?.name ?? "Breakfast plate",
    merchantId: shop.id,
    merchantName: shop.name,
    address: shop.address,
    city: shop.city,
    state: shop.state,
    postalCode: shop.postalCode,
    logoUrl: null,
    storeNumber: null,
    expiresAt: soon(52),
    pickupAt: null,
    pickupUntil: soon(180),
    approval: "confirmed",
    offer: null,
    insteadOf: null,
  };
};

const gifts: Gift[] = [
  {
    id: id(701),
    giftCents: 1700,
    tipCents: 0,
    feeCents: 0,
    status: "paid",
    createdAt: soon(-60 * 26),
    itemName: "Breakfast plate",
    quantity: 2,
    area: null,
    thanks: ["This made my day."],
  },
  {
    id: id(702),
    giftCents: 2500,
    tipCents: 0,
    feeCents: 0,
    status: "paid",
    createdAt: soon(-60 * 24 * 9),
    itemName: null,
    quantity: 1,
    area: null,
    thanks: [],
  },
];

const managed = (): ManagedWall[] => {
  const cafe = merchants[0] as Merchant;
  return [
    {
      id: cafe.id,
      name: cafe.name,
      heldForPayout: 0,
      kind: "one_location",
      storeNumber: null,
      role: "admin",
      can: {
        items: true,
        stock: true,
        pickup: true,
        logo: true,
        team: true,
        payments: true,
      },
      pickup: null,
      logoUrl: null,
      checklist: [
        { id: "approved", done: true },
        { id: "first_item", done: true },
        { id: "item_photo", done: false },
        { id: "first_handover", done: true },
      ],
      live: true,
      items: (menus[cafe.id] ?? []).map((i, n) => ({
        ...i,
        pricePending: false,
        interested: 0,
        ownStock: n === 1 ? 2 : 0,
        held: n === 0 ? 1 : 0,
        redeemed: 14 - n * 4,
      })),
      holds: [
        {
          id: id(850),
          itemName: "Breakfast plate",
          itemId: menus[cafe.id]?.[0]?.id ?? null,
          expiresAt: soon(38),
          claimedAt: soon(-22),
          pickupAt: soon(30),
          claimer: { name: "Jordan Lee", email: "jordan@example.org" },
          approval: "confirmed",
          offer: null,
          insteadOf: null,
          offerUntil: soon(240),
        },
      ],
      approval: "auto",
      approvalAllowed: true,
      handedOver: [
        {
          id: id(851),
          itemName: "Coffee",
          claimedAt: soon(-95),
          handedAt: soon(-80),
          claimer: null,
          thanks: "Thank you.",
        },
      ],
    },
  ];
};

const config: AppConfig = {
  settings: {
    ...DEFAULT_APP_SETTINGS,
    payments: { ...DEFAULT_APP_SETTINGS.payments, enabled: true },
  },
  // Not a real key: it opens the Give tab so it can be photographed. Paying is
  // refused below.
  stripePublishableKey: "pk_test_demo",
  googleWebClientId: null,
  googleIosClientId: null,
  brandLogoUrl: null,
};

const off = async (): Promise<never> => {
  throw new Error("demo");
};
const nothing = async () => {};

export const demoAccount = account;

// Stands in for every call the app makes. Reading works; anything that would
// change real data does nothing.
export const demoApi = {
  config: async () => config,
  merchants: async () => ({ merchants }),
  wanted: async () => ({
    places: [
      {
        id: id(991),
        name: "Sunrise Bakery",
        items: "bread and pastries",
        interested: 4,
        mine: false,
      },
    ],
  }),
  wantItem: async () => ({ interested: 1, mine: true }),
  unwantItem: async () => ({ interested: 0, mine: false }),
  want: async () => undefined,
  unwant: async () => undefined,
  suggestBusiness: async () => ({
    ok: true as const,
    id: id(870),
    link: inviteLink(id(870)),
    canEmail: true,
  }),
  emailInvite: async () => undefined,
  givePlaces: async () => ({
    places: [
      ...merchants.map((m) => ({
        id: m.id,
        name: m.name,
        city: m.city,
        state: m.state,
        logoUrl: m.logoUrl,
        ready: true,
        hoped: 0,
        test: false,
      })),
      {
        id: id(990),
        name: "Maple Street Laundry",
        city: "Austin",
        state: "TX",
        logoUrl: null,
        ready: false,
        hoped: 0,
        test: false,
      },
    ],
  }),
  suggestAddress: async () => ({ suggestions: [] }),
  signup: off,
  signupPrefillStatus: async () => ({ enabled: false }),
  signupPrefill: off,
  signIn: async () => ({ token: "demo", account }),
  redeemInvite: async () => ({ token: "demo", account }),
  me: async () => account,
  setAvatar: async () => account,
  removeAvatar: async () => account,
  setChoices: async (body: AccountChoices) => ({
    ...account,
    ...body,
  }),
  feed: async () => ({
    areas: ["Atlanta, GA"],
    entries: [
      {
        id: id(870),
        name: "Ava",
        initials: "A",
        avatar: null,
        item: "2 × Breakfast plate",
        placeId: id(1),
        placeName: "Corner Cafe",
        area: "Atlanta, GA",
        at: soon(-40),
      },
      {
        id: id(871),
        name: null,
        initials: null,
        avatar: null,
        item: null,
        placeId: null,
        placeName: null,
        area: "Atlanta, GA",
        at: soon(-60 * 5),
      },
      {
        id: id(872),
        name: "Rosa D.",
        initials: "RD",
        avatar: null,
        item: "1 × Grocery bag",
        placeId: id(5),
        placeName: "Fresh Market",
        area: "Atlanta, GA",
        at: soon(-60 * 26),
      },
    ],
  }),
  signOut: nothing,
  deleteAccount: nothing,
  createGift: off,
  giveCities: async () => ({
    cities: [...new Set(merchants.map((m) => `${m.city}|${m.state}`))].map(
      (text) => {
        const [city = "", state = ""] = text.split("|");
        return { city, state };
      },
    ),
  }),
  gifts: async () => ({ gifts }),
  wall: async (wallId: string) => ({
    merchant:
      merchants.find((m) => m.id === wallId) ?? (merchants[0] as Merchant),
    items: menus[wallId] ?? [],
    hoped: [],
    pickup: {
      lines: ["Weekdays, after 2:00 PM", "Sat, 9:00 AM to 12:00 PM"],
      note: "Ask at the counter",
      openNow: true,
      closesAt: null,
      closesClock: null,
      claimableNow: true,
    },
  }),
  claim: async (itemId: string) => {
    const ticket = ticketFor(itemId);
    tickets = [ticket];
    return ticket;
  },
  tickets: async () => ({ tickets }),
  setPickupTime: async (_ticketId: string, pickupAt: string) => {
    tickets = tickets.map((ticket) => ({ ...ticket, pickupAt }));
    return tickets[0] as Ticket;
  },
  acceptOffer: async () => tickets[0] as Ticket,
  answerHold: nothing,
  setApproval: nothing,
  pickedUp: async () => ({ pickedUp }),
  sayThanks: async (ticketId: string, body: ThanksInput) => {
    pickedUp = pickedUp.map((one) =>
      one.id === ticketId
        ? { ...one, thanked: { ...one.thanked, [body.to]: body.message } }
        : one,
    );
  },
  giveBack: async () => {
    tickets = [];
  },
  myWalls: async () => ({ walls: managed(), pending: [] }),
  savePushToken: nothing,
  removePushToken: nothing,
  addItem: async () => ({ id: "00000000-0000-4000-8000-000000000001" }),
  saveItem: nothing,
  removeItem: nothing,
  uploadItemMedia: nothing,
  uploadLogo: nothing,
  removeLogo: nothing,
  removeItemMedia: nothing,
  setStock: nothing,
  savePickup: nothing,
  clearPickup: nothing,
  saveStoreNumber: nothing,
  team: async () => staff,
  addToTeam: off,
  setTeamRole: async () => staff,
  removeFromTeam: async () => staff,
  cancelTeamInvite: async () => staff,
  payments: async () => ({
    account: {
      status: "not_available" as const,
      bank: null,
      canDisconnect: false,
    },
    handedOverCents: 11900,
    waitingCents: 2550,
    paidOutCents: 0,
    recent: [
      {
        id: id(860),
        itemName: "Breakfast plate",
        amountCents: 850,
        status: "handed_over" as const,
        at: soon(-90),
        giver: {
          name: "Rosa D.",
          handle: null,
          avatar: null,
          since: soon(-60 * 24 * 200),
          gifts: 12,
          places: ["Corner Cafe", "Sweet Bakery"],
          placeCount: 2,
        },
      },
      {
        id: id(861),
        itemName: "Breakfast plate",
        amountCents: 850,
        status: "held" as const,
        at: soon(-200),
        giver: null,
      },
      {
        id: id(862),
        itemName: "Coffee",
        amountCents: 300,
        status: "waiting" as const,
        at: soon(-60 * 20),
        giver: null,
      },
    ],
  }),
  payoutLink: off,
  disconnectPayouts: off,
  handOver: async () => ({ itemName: "Breakfast plate" }),
};
