import { isRecord } from "@/lib/utils";
import { foldForSlug } from "@/lib/strings";
import {
  getDefaultLegalPage,
  normalizeLegalPage,
  type LegalPageData,
} from "@/lib/site-config/legal-pages";
export const CONTENT_PAGE_KEYS = [
  "terms",
  "privacy",
  "returns",
  "cookies",
  "accessibility",
  "contact",
  "faq",
  "about",
  "affiliate-terms",
] as const;

export type ContentPageKey = (typeof CONTENT_PAGE_KEYS)[number];

/**
 * What `{returnWindow}` says: the window the store enforces, in days from
 * delivery. The returns page once carried its own wording for this; it is a
 * sectioned legal page now, and the phrase is fixed here so copy written
 * with the placeholder still reads right.
 */
export const RETURN_WINDOW_WORDING = "{windowDays} days from delivery";

/** The values `{storeName}`, `{returnWindow}` and `{windowDays}` stand for. */
export interface ContentPlaceholders {
  storeName: string;
  /** Normally `RETURN_WINDOW_WORDING`. */
  returnWindow: string;
  /**
   * The return window in days as the store enforces it (Settings → Orders →
   * Returns), so copy that quotes it cannot drift from the rule.
   */
  windowDays: string;
  /**
   * The store takes returns with no time limit: `{windowDays}` has no number
   * to stand for, and the sentences around it are said over instead.
   */
  windowUnlimited?: boolean;
}

/** `{windowDays}` and its no-limit flag, from the window in days or null. */
export function windowPlaceholders(
  windowDays: number | null,
): Pick<ContentPlaceholders, "windowDays" | "windowUnlimited"> {
  return windowDays === null
    ? { windowDays: "", windowUnlimited: true }
    : { windowDays: String(windowDays), windowUnlimited: false };
}

/** "Any" at the start of a sentence, "any" inside one. */
function anyAt(text: string, offset: number): string {
  return /(^|[.!?]\s*)$/.test(text.slice(0, offset)) ? "Any" : "any";
}

/**
 * `{windowDays}` for a store with no time limit on returns. No number is
 * honest there, so the phrases the default copy is written in are said over
 * — "within {windowDays} days of delivery" becomes "any time after delivery"
 * — and any other use reads "unlimited".
 */
function withoutTimeLimit(value: string): string {
  return value
    .replace(
      /\bwithin\s+\{windowDays\}\s+days?\s+(?:of|from|after)\s+(delivery|receipt|purchase)\b/gi,
      (_match, event: string, offset: number, text: string) =>
        `${anyAt(text, offset)} time after ${event}`,
    )
    .replace(
      /\{windowDays\}\s+days?\s+(?:of|from|after)\s+(delivery|receipt|purchase)\b/gi,
      (_match, event: string, offset: number, text: string) =>
        `${anyAt(text, offset)} time after ${event}`,
    )
    .replace(/\bwithin\s+\{windowDays\}\s+days?\b/gi, "at any time")
    .replace(/\{windowDays\}\s+days?\b/gi, "any number of days")
    .replace(/\{windowDays\}/g, "unlimited");
}

/**
 * Fill the placeholders a merchant may leave in page copy.
 *
 * The default About, Returns and FAQ text is written with them so a fresh
 * install reads correctly under any store name and window, and the admin
 * editors tell merchants they may use them. Every reader of that copy has to
 * fill them — the page views, and the AI sales agent, which would otherwise
 * quote "{storeName}" back at the customer. `{returnWindow}` is filled first:
 * the wording it stands for may itself say `{windowDays}`.
 */
export function fillContentPlaceholders(
  value: string,
  vars: ContentPlaceholders,
): string {
  const filled = value
    .replace(/\{storeName\}/g, vars.storeName)
    .replace(/\{returnWindow\}/g, vars.returnWindow);
  if (vars.windowUnlimited) return withoutTimeLimit(filled);
  // A one-day window reads "1 day", not "1 days".
  return filled
    .replace(/\{windowDays\}(\s+)days\b/g, (_match, space: string) =>
      vars.windowDays === "1" ? `1${space}day` : `${vars.windowDays}${space}days`,
    )
    .replace(/\{windowDays\}/g, vars.windowDays);
}

/** Every string in a page's data, placeholders filled — for a page view. */
export function fillContentPagePlaceholders<T>(value: T, vars: ContentPlaceholders): T {
  if (typeof value === "string") return fillContentPlaceholders(value, vars) as T;
  if (Array.isArray(value)) {
    return value.map((entry) => fillContentPagePlaceholders(entry, vars)) as T;
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, entry]) => [
        key,
        fillContentPagePlaceholders(entry, vars),
      ]),
    ) as T;
  }
  return value;
}

export interface FaqItem {
  id: string;
  question: string;
  answer: string;
}

interface FaqPageData {
  title: string;
  subtitle: string;
  items: FaqItem[];
  visible: boolean;
}

export interface ContactPageData {
  title: string;
  description: string;
  heroImageUrl: string;
  getInTouchTitle: string;
  getInTouchDescription: string;
  formTitle: string;
  formDescription: string;
  headOfficeTitle: string;
  emailTitle: string;
  phoneTitle: string;
  hoursTitle: string;
  supportHours: string;
  showMap: boolean;
  mapTitle: string;
  mapDescription: string;
  mapProvider: "google" | "openstreetmap" | "custom";
  mapAddress: string;
  mapLatitude: string;
  mapLongitude: string;
  mapZoom: number;
  mapHeight: number;
  mapEmbedUrl: string;
  mapButtonLabel: string;
  showSocialLinks: boolean;
  visible: boolean;
}

export const ABOUT_STAT_KEYS = [
  "sellers",
  "products",
  "orders",
  "customers",
  "founded",
] as const;
export type AboutStatKey = (typeof ABOUT_STAT_KEYS)[number];

/**
 * The icon vocabulary the values strip offers — the same fixed set the
 * service-benefits section stores, so the storefront resolves both through
 * one lookup (`tests/about-page-config.test.ts` pins them equal).
 */
export const ABOUT_VALUE_ICONS = [
  "shield",
  "wallet",
  "truck",
  "returns",
  "support",
  "discount",
  "gift",
] as const;
export type AboutValueIcon = (typeof ABOUT_VALUE_ICONS)[number];

export interface AboutStat {
  key: AboutStatKey;
  enabled: boolean;
  label: string;
  /**
   * Empty means "count it live from the catalogue and orders"; anything else
   * is shown verbatim. `founded` has nothing to count, so it only ever shows
   * when this is filled in.
   */
  manualValue: string;
}

export interface AboutStep {
  id: string;
  title: string;
  description: string;
}

export interface AboutProtectionItem {
  id: string;
  title: string;
  text: string;
}

export interface AboutValueItem {
  id: string;
  icon: AboutValueIcon;
  title: string;
  text: string;
}

export interface AboutMilestone {
  id: string;
  year: string;
  text: string;
}

export interface AboutTeamMember {
  id: string;
  name: string;
  role: string;
  bio: string;
  imageUrl: string;
  linkUrl: string;
}

/**
 * The About Us page. Every optional section hides itself when its content is
 * empty or its switch is off, so a fresh install renders the required
 * sections with the default copy and nothing else — never an empty box.
 * `{storeName}` and `{returnWindow}` in any string are filled at render.
 */
export interface AboutPageData {
  title: string;
  eyebrow: string;
  headline: string;
  description: string;
  heroImageUrl: string;
  primaryCtaLabel: string;
  secondaryCtaLabel: string;
  showStats: boolean;
  stats: AboutStat[];
  statsFootnote: string;
  howItWorksTitle: string;
  howItWorksDescription: string;
  shopperStepsTitle: string;
  shopperSteps: AboutStep[];
  showSellerSteps: boolean;
  sellerStepsTitle: string;
  sellerSteps: AboutStep[];
  sellerCtaLabel: string;
  protectionItems: AboutProtectionItem[];
  valuesTitle: string;
  missionStatement: string;
  values: AboutValueItem[];
  storyTitle: string;
  storyBody: string;
  milestonesTitle: string;
  milestones: AboutMilestone[];
  showTeam: boolean;
  teamTitle: string;
  teamDescription: string;
  members: AboutTeamMember[];
  showTestimonials: boolean;
  testimonialsTitle: string;
  testimonialsDescription: string;
  testimonialsMinRating: number;
  showContact: boolean;
  contactTitle: string;
  contactDescription: string;
  ctaTitle: string;
  ctaDescription: string;
  ctaPrimaryLabel: string;
  ctaSecondaryLabel: string;
  metaTitle: string;
  metaDescription: string;
  visible: boolean;
}

/** Hard caps on the repeatable lists, enforced on every read. */
export const ABOUT_PAGE_LIMITS = {
  steps: 5,
  protectionItems: 4,
  values: 6,
  milestones: 6,
  members: 12,
} as const;

export interface CustomPageData {
  id: string;
  title: string;
  handle: string;
  content: string;
  metaTitle: string;
  metaDescription: string;
  visible: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ContentPagesSettings {
  terms: LegalPageData;
  privacy: LegalPageData;
  returns: LegalPageData;
  cookies: LegalPageData;
  accessibility: LegalPageData;
  contact: ContactPageData;
  faq: FaqPageData;
  about: AboutPageData;
  "affiliate-terms": LegalPageData;
  customPages: CustomPageData[];
}

interface HeaderAppPageOption {
  label: string;
  publicPath: string;
  keywords: string[];
}

export const HEADER_APP_PAGE_OPTIONS: HeaderAppPageOption[] = [
  {
    label: "Home",
    publicPath: "/",
    keywords: ["home", "storefront"],
  },
  {
    label: "Products",
    publicPath: "/products",
    keywords: ["products", "shop", "catalog"],
  },
  {
    label: "Collections",
    publicPath: "/collections",
    keywords: ["collections", "groups"],
  },
  {
    label: "Categories",
    publicPath: "/categories",
    keywords: ["categories", "category", "departments"],
  },
  {
    label: "Brands",
    publicPath: "/brands",
    keywords: ["brands", "brand", "manufacturers"],
  },
  {
    label: "Vendors",
    publicPath: "/vendors",
    keywords: ["vendors", "sellers", "stores", "marketplace"],
  },
  {
    label: "Blog",
    publicPath: "/blog",
    keywords: ["blog", "articles", "news"],
  },
  {
    label: "Track Order",
    publicPath: "/track-order",
    keywords: ["track", "tracking", "order"],
  },
  {
    label: "Returns",
    publicPath: "/returns",
    keywords: ["returns", "refund", "support"],
  },
  {
    label: "Become a Vendor",
    publicPath: "/become-vendor",
    keywords: ["vendor", "seller", "sell"],
  },
  {
    label: "Pre-order",
    publicPath: "/pre-order",
    keywords: ["pre-order", "preorder", "coming soon"],
  },
  {
    label: "Cart",
    publicPath: "/cart",
    keywords: ["cart", "basket"],
  },
  {
    label: "Checkout",
    publicPath: "/checkout",
    keywords: ["checkout", "payment", "purchase"],
  },
  {
    label: "Account",
    publicPath: "/account",
    keywords: ["account", "customer"],
  },
  {
    label: "Orders",
    publicPath: "/account/orders",
    keywords: ["orders", "purchases"],
  },
  {
    label: "Pre-orders",
    publicPath: "/account/orders/pre-orders",
    keywords: ["pre-orders", "preorders", "account orders"],
  },
  {
    label: "Inbox",
    publicPath: "/account/inbox",
    keywords: ["inbox", "messages", "support"],
  },
  {
    label: "Notifications",
    publicPath: "/account/notifications",
    keywords: ["notifications", "alerts"],
  },
  {
    label: "Wishlist",
    publicPath: "/account/wishlist",
    keywords: ["wishlist", "saved"],
  },
  {
    label: "Profile",
    publicPath: "/account/profile",
    keywords: ["profile", "customer profile"],
  },
  {
    label: "Addresses",
    publicPath: "/account/addresses",
    keywords: ["addresses", "shipping address"],
  },
  {
    label: "Preferences",
    publicPath: "/account/preferences",
    keywords: ["preferences", "settings"],
  },
  {
    label: "Security",
    publicPath: "/account/security",
    keywords: ["security", "password"],
  },
];

export const CONTENT_PAGE_META: Record<
  ContentPageKey,
  {
    adminTitle: string;
    adminPath: string;
    publicPath: string;
    description: string;
  }
> = {
  terms: {
    adminTitle: "Terms of Service",
    adminPath: "/admin/online-store/pages/terms-of-service",
    publicPath: "/terms",
    description: "Manage your storefront terms for customer usage and obligations.",
  },
  privacy: {
    adminTitle: "Privacy Policy",
    adminPath: "/admin/online-store/pages/privacy-policy",
    publicPath: "/privacy",
    description: "Manage how customer data is collected, stored, and used.",
  },
  returns: {
    adminTitle: "Return and Refund Policy",
    adminPath: "/admin/online-store/pages/return-and-refund-policy",
    publicPath: "/returns",
    description: "Manage return windows, eligibility rules, refund timing, and support copy.",
  },
  cookies: {
    adminTitle: "Cookie Policy",
    adminPath: "/admin/online-store/pages/cookie-policy",
    publicPath: "/cookies",
    description: "Manage cookie usage, consent details, and tracking disclosures.",
  },
  accessibility: {
    adminTitle: "Accessibility",
    adminPath: "/admin/online-store/pages/accessibility",
    publicPath: "/accessibility",
    description: "Manage your accessibility commitments and support details.",
  },
  contact: {
    adminTitle: "Contact Us",
    adminPath: "/admin/online-store/pages/contact",
    publicPath: "/contact",
    description: "Manage your storefront contact page, form copy, and map.",
  },
  faq: {
    adminTitle: "FAQ",
    adminPath: "/admin/online-store/pages/faq",
    publicPath: "/faq",
    description: "Manage your frequently asked questions and customer support guidance.",
  },
  about: {
    adminTitle: "About Us",
    adminPath: "/admin/online-store/pages/about",
    publicPath: "/about",
    description:
      "Manage your company story, numbers, values, team, and calls to action.",
  },
  "affiliate-terms": {
    adminTitle: "Affiliate Terms",
    adminPath: "/admin/online-store/pages/affiliate-terms",
    publicPath: "/affiliate-terms",
    description:
      "Manage the terms an affiliate accepts when they apply to the affiliate program.",
  },
};

export const RESERVED_CONTENT_PAGE_HANDLES = new Set([
  "terms",
  "privacy",
  "cookies",
  "accessibility",
  "faq",
  "products",
  "collections",
  "cart",
  "checkout",
  "account",
  "returns",
  "contact",
  "about",
  "affiliate-terms",
  "affiliate",
]);

export function slugifyContentPageHandle(value: string): string {
  return foldForSlug(value)
    .trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

const DEFAULT_CONTENT_PAGES_SETTINGS: ContentPagesSettings = {
  // The legal pages (terms, privacy, returns, cookies, accessibility and
  // affiliate-terms) start from their starter sections
  // (lib/site-config/legal-pages.ts).
  terms: getDefaultLegalPage("terms"),
  privacy: getDefaultLegalPage("privacy"),
  returns: getDefaultLegalPage("returns"),
  cookies: getDefaultLegalPage("cookies"),
  accessibility: getDefaultLegalPage("accessibility"),
  contact: {
    title: "Contact Us",
    description:
      "Have a question about an order, product, vendor, or account? Our team is ready to help you find the right answer.",
    heroImageUrl: "/contact-hero-storify.png",
    getInTouchTitle: "Get in Touch",
    getInTouchDescription:
      "Reach us through the details below, or send a message and we will get back to you as soon as possible.",
    formTitle: "Send us a message",
    formDescription:
      "Share the details and our support team will route your message to the right person.",
    headOfficeTitle: "Head Office",
    emailTitle: "Email Us",
    phoneTitle: "Call Us",
    hoursTitle: "Support Hours",
    supportHours: "Sunday to Thursday, 9:00 AM - 6:00 PM",
    showMap: true,
    mapTitle: "Visit Our Store",
    mapDescription:
      "Use the map below to find our office location and plan your visit.",
    mapProvider: "google",
    mapAddress: "",
    mapLatitude: "",
    mapLongitude: "",
    mapZoom: 14,
    mapHeight: 440,
    mapEmbedUrl: "",
    mapButtonLabel: "Open in Google Maps",
    showSocialLinks: true,
    visible: true,
  },
  faq: {
    title: "Frequently Asked Questions",
    subtitle: "Find quick answers to common questions about shopping, shipping, and returns.",
    visible: true,
    items: [
      {
        id: "faq-shipping",
        question: "How long does shipping take?",
        answer:
          "Standard shipping usually takes 3-7 business days depending on your location.",
      },
      {
        id: "faq-returns",
        question: "What is your return policy?",
        answer:
          "You can return eligible items within {windowDays} days of delivery. Items must be unused and in original packaging.",
      },
      {
        id: "faq-tracking",
        question: "How can I track my order?",
        answer:
          "Once your order ships, you will receive a tracking link by email and in your account order history.",
      },
    ],
  },
  about: {
    title: "About Us",
    eyebrow: "About {storeName}",
    headline: "Independent sellers. One checkout you can trust.",
    description:
      "Verified independent sellers list their own products and ship to you directly. {storeName} handles payment, tracking and returns, so ordering from a two-person workshop is as safe as ordering from a warehouse.",
    heroImageUrl: "",
    primaryCtaLabel: "Start shopping",
    secondaryCtaLabel: "Sell on {storeName}",
    showStats: true,
    stats: [
      { key: "sellers", enabled: true, label: "Active sellers", manualValue: "" },
      { key: "products", enabled: true, label: "Products listed", manualValue: "" },
      { key: "orders", enabled: true, label: "Orders delivered", manualValue: "" },
      { key: "customers", enabled: false, label: "Happy customers", manualValue: "" },
      { key: "founded", enabled: false, label: "Trading since", manualValue: "" },
    ],
    statsFootnote: "Counted from live catalogue and order data.",
    howItWorksTitle: "How {storeName} works",
    howItWorksDescription: "Two sides of one marketplace.",
    shopperStepsTitle: "For shoppers",
    shopperSteps: [
      {
        id: "shopper-browse",
        title: "Browse everything at once",
        description: "Search across every seller, or shop one store's own page.",
      },
      {
        id: "shopper-checkout",
        title: "One cart, one checkout",
        description:
          "Pay once, even when the order comes from three different sellers.",
      },
      {
        id: "shopper-track",
        title: "Track it to your door",
        description:
          "Follow each parcel from the seller's shelf to your address.",
      },
    ],
    showSellerSteps: true,
    sellerStepsTitle: "For sellers",
    sellerSteps: [
      {
        id: "seller-apply",
        title: "Apply",
        description:
          "Tell us about your business. Most applications are answered in two working days.",
      },
      {
        id: "seller-verified",
        title: "Get verified",
        description:
          "Approved sellers get a store page, a dashboard and their own shipping rates.",
      },
      {
        id: "seller-paid",
        title: "Sell and get paid",
        description: "Payouts on a regular schedule, with every fee itemised.",
      },
    ],
    sellerCtaLabel: "Become a vendor",
    protectionItems: [
      {
        id: "protection-payment",
        title: "Secure payment",
        text: "Handled by our payment partners. Card details never touch our servers.",
      },
      {
        id: "protection-returns",
        title: "Easy returns",
        text: "Start a return from your order page within {returnWindow}.",
      },
      {
        id: "protection-verified",
        title: "Verified sellers",
        text: "Business details are checked before the first listing goes live.",
      },
    ],
    valuesTitle: "What we stand for",
    missionStatement:
      "{storeName} exists so a one-person workshop can sell on the same terms as a warehouse.",
    values: [
      {
        id: "value-verified",
        icon: "shield",
        title: "Verified sellers",
        text: "Checked before the first listing.",
      },
      {
        id: "value-fees",
        icon: "wallet",
        title: "Fair, published fees",
        text: "One commission rate. No surprise deductions.",
      },
      {
        id: "value-local",
        icon: "truck",
        title: "Local first",
        text: "Sellers near you ship faster and cost less to reach.",
      },
      {
        id: "value-returns",
        icon: "returns",
        title: "Easy returns",
        text: "Time to change your mind on most items.",
      },
    ],
    storyTitle: "How {storeName} started",
    storyBody:
      "<p>{storeName} started with a simple observation: good products were sitting in small workshops with no way to reach anyone beyond their own street.</p><p>So we built the thing those sellers actually needed: a shared storefront where each of them keeps their own name, their own prices and their own customers, while the hard parts of selling online are handled once, for everyone.</p><p>Every seller on {storeName} runs their own shop. We keep the lights on.</p>",
    milestonesTitle: "Milestones",
    milestones: [],
    showTeam: false,
    teamTitle: "The team",
    teamDescription:
      "A small team. These are the people you are most likely to hear from.",
    members: [],
    showTestimonials: true,
    testimonialsTitle: "What shoppers say",
    testimonialsDescription:
      "Pulled automatically from approved reviews rated four stars or higher.",
    testimonialsMinRating: 4,
    showContact: true,
    contactTitle: "Where to find us",
    contactDescription: "",
    ctaTitle: "Ready when you are",
    ctaDescription:
      "Browse the catalogue, or open a store of your own on {storeName}.",
    ctaPrimaryLabel: "Start shopping",
    ctaSecondaryLabel: "Sell on {storeName}",
    metaTitle: "",
    metaDescription: "",
    visible: true,
  },
  "affiliate-terms": getDefaultLegalPage("affiliate-terms"),
  customPages: [],
};

function normalizeString(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

function normalizeBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function normalizeNumber(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
): number {
  const next =
    typeof value === "number"
      ? value
      : typeof value === "string"
        ? Number(value)
        : Number.NaN;

  if (!Number.isFinite(next)) return fallback;
  return Math.min(max, Math.max(min, Math.round(next)));
}

function normalizeMapProvider(
  value: unknown,
  fallback: ContactPageData["mapProvider"],
): ContactPageData["mapProvider"] {
  return value === "google" || value === "openstreetmap" || value === "custom"
    ? value
    : fallback;
}

function normalizeFaqItems(value: unknown): FaqItem[] {
  const fallbackItems = DEFAULT_CONTENT_PAGES_SETTINGS.faq.items;
  const source = Array.isArray(value) ? value : [];

  const normalized = source
    .map((item, index) => {
      if (!isRecord(item)) return null;

      const fallback = fallbackItems[index] ?? fallbackItems[0];
      const id = normalizeString(item.id, `faq-${index + 1}`);
      const question = normalizeString(item.question, fallback.question);
      const answer = normalizeString(item.answer, fallback.answer);

      return {
        id,
        question,
        answer,
      };
    })
    .filter((item): item is FaqItem => Boolean(item));

  if (normalized.length > 0) {
    return normalized;
  }

  return JSON.parse(JSON.stringify(fallbackItems)) as FaqItem[];
}

function normalizeCustomPages(value: unknown): CustomPageData[] {
  const source = Array.isArray(value) ? value : [];

  const normalized = source
    .map((item, index) => {
      if (!isRecord(item)) return null;

      const id = normalizeString(item.id, `page-${index + 1}`);
      const title = normalizeString(item.title, `Page ${index + 1}`);
      const handle = normalizeString(item.handle, `page-${index + 1}`);
      const content = normalizeString(item.content, "");
      const metaTitle = normalizeString(item.metaTitle, "");
      const metaDescription = normalizeString(item.metaDescription, "");
      const visible = typeof item.visible === "boolean" ? item.visible : true;
      const createdAt = normalizeString(item.createdAt, new Date().toISOString());
      const updatedAt = normalizeString(item.updatedAt, createdAt);

      return {
        id,
        title,
        handle,
        content,
        metaTitle,
        metaDescription,
        visible,
        createdAt,
        updatedAt,
      };
    })
    .filter((item): item is CustomPageData => Boolean(item));

  return normalized;
}

function cloneList<T>(items: T[]): T[] {
  return JSON.parse(JSON.stringify(items)) as T[];
}

/**
 * A repeatable About list. Unset (not an array) means "never edited" and
 * yields the defaults; an array — even an empty one — is the merchant's own
 * list, so clearing a section really clears it and the storefront hides it.
 */
function normalizeAboutList<T>(
  value: unknown,
  fallback: T[],
  max: number,
  map: (item: Record<string, unknown>, index: number) => T,
): T[] {
  if (!Array.isArray(value)) return cloneList(fallback);
  return value
    .filter(isRecord)
    .slice(0, max)
    .map((item, index) => map(item, index));
}

function normalizeAboutValueIcon(
  value: unknown,
  fallback: AboutValueIcon,
): AboutValueIcon {
  return (ABOUT_VALUE_ICONS as readonly string[]).includes(value as string)
    ? (value as AboutValueIcon)
    : fallback;
}

function normalizeAboutStats(value: unknown, fallback: AboutStat[]): AboutStat[] {
  const source = Array.isArray(value) ? value.filter(isRecord) : [];
  // Fixed order and exactly one row per key: the editor renders the rows, the
  // storefront skips disabled ones, and nothing a merchant saves can drop or
  // duplicate a stat.
  return ABOUT_STAT_KEYS.map((key) => {
    const defaults = fallback.find((item) => item.key === key) ?? {
      key,
      enabled: false,
      label: key,
      manualValue: "",
    };
    const item = source.find((entry) => entry.key === key) ?? {};
    return {
      key,
      enabled: normalizeBoolean(item.enabled, defaults.enabled),
      label: normalizeString(item.label, defaults.label),
      manualValue: normalizeString(item.manualValue, defaults.manualValue).trim(),
    };
  });
}

function normalizeAboutSteps(value: unknown, fallback: AboutStep[]): AboutStep[] {
  return normalizeAboutList(
    value,
    fallback,
    ABOUT_PAGE_LIMITS.steps,
    (item, index) => ({
      id: normalizeString(item.id, `step-${index + 1}`),
      title: normalizeString(item.title, ""),
      description: normalizeString(item.description, ""),
    }),
  );
}

function normalizeAboutPage(
  value: Record<string, unknown>,
  defaults: AboutPageData,
): AboutPageData {
  return {
    title: normalizeString(value.title, defaults.title),
    eyebrow: normalizeString(value.eyebrow, defaults.eyebrow),
    headline: normalizeString(value.headline, defaults.headline),
    description: normalizeString(value.description, defaults.description),
    heroImageUrl: normalizeString(value.heroImageUrl, defaults.heroImageUrl),
    primaryCtaLabel: normalizeString(
      value.primaryCtaLabel,
      defaults.primaryCtaLabel,
    ),
    secondaryCtaLabel: normalizeString(
      value.secondaryCtaLabel,
      defaults.secondaryCtaLabel,
    ),
    showStats: normalizeBoolean(value.showStats, defaults.showStats),
    stats: normalizeAboutStats(value.stats, defaults.stats),
    statsFootnote: normalizeString(value.statsFootnote, defaults.statsFootnote),
    howItWorksTitle: normalizeString(
      value.howItWorksTitle,
      defaults.howItWorksTitle,
    ),
    howItWorksDescription: normalizeString(
      value.howItWorksDescription,
      defaults.howItWorksDescription,
    ),
    shopperStepsTitle: normalizeString(
      value.shopperStepsTitle,
      defaults.shopperStepsTitle,
    ),
    shopperSteps: normalizeAboutSteps(value.shopperSteps, defaults.shopperSteps),
    showSellerSteps: normalizeBoolean(
      value.showSellerSteps,
      defaults.showSellerSteps,
    ),
    sellerStepsTitle: normalizeString(
      value.sellerStepsTitle,
      defaults.sellerStepsTitle,
    ),
    sellerSteps: normalizeAboutSteps(value.sellerSteps, defaults.sellerSteps),
    sellerCtaLabel: normalizeString(value.sellerCtaLabel, defaults.sellerCtaLabel),
    protectionItems: normalizeAboutList(
      value.protectionItems,
      defaults.protectionItems,
      ABOUT_PAGE_LIMITS.protectionItems,
      (item, index) => ({
        id: normalizeString(item.id, `protection-${index + 1}`),
        title: normalizeString(item.title, ""),
        text: normalizeString(item.text, ""),
      }),
    ),
    valuesTitle: normalizeString(value.valuesTitle, defaults.valuesTitle),
    missionStatement: normalizeString(
      value.missionStatement,
      defaults.missionStatement,
    ),
    values: normalizeAboutList(
      value.values,
      defaults.values,
      ABOUT_PAGE_LIMITS.values,
      (item, index) => ({
        id: normalizeString(item.id, `value-${index + 1}`),
        icon: normalizeAboutValueIcon(item.icon, "shield"),
        title: normalizeString(item.title, ""),
        text: normalizeString(item.text, ""),
      }),
    ),
    storyTitle: normalizeString(value.storyTitle, defaults.storyTitle),
    storyBody: normalizeString(value.storyBody, defaults.storyBody),
    milestonesTitle: normalizeString(
      value.milestonesTitle,
      defaults.milestonesTitle,
    ),
    milestones: normalizeAboutList(
      value.milestones,
      defaults.milestones,
      ABOUT_PAGE_LIMITS.milestones,
      (item, index) => ({
        id: normalizeString(item.id, `milestone-${index + 1}`),
        year: normalizeString(item.year, ""),
        text: normalizeString(item.text, ""),
      }),
    ),
    showTeam: normalizeBoolean(value.showTeam, defaults.showTeam),
    teamTitle: normalizeString(value.teamTitle, defaults.teamTitle),
    teamDescription: normalizeString(
      value.teamDescription,
      defaults.teamDescription,
    ),
    members: normalizeAboutList(
      value.members,
      defaults.members,
      ABOUT_PAGE_LIMITS.members,
      (item, index) => ({
        id: normalizeString(item.id, `member-${index + 1}`),
        name: normalizeString(item.name, ""),
        role: normalizeString(item.role, ""),
        bio: normalizeString(item.bio, ""),
        imageUrl: normalizeString(item.imageUrl, ""),
        linkUrl: normalizeString(item.linkUrl, ""),
      }),
    ),
    showTestimonials: normalizeBoolean(
      value.showTestimonials,
      defaults.showTestimonials,
    ),
    testimonialsTitle: normalizeString(
      value.testimonialsTitle,
      defaults.testimonialsTitle,
    ),
    testimonialsDescription: normalizeString(
      value.testimonialsDescription,
      defaults.testimonialsDescription,
    ),
    testimonialsMinRating: normalizeNumber(
      value.testimonialsMinRating,
      defaults.testimonialsMinRating,
      1,
      5,
    ),
    showContact: normalizeBoolean(value.showContact, defaults.showContact),
    contactTitle: normalizeString(value.contactTitle, defaults.contactTitle),
    contactDescription: normalizeString(
      value.contactDescription,
      defaults.contactDescription,
    ),
    ctaTitle: normalizeString(value.ctaTitle, defaults.ctaTitle),
    ctaDescription: normalizeString(value.ctaDescription, defaults.ctaDescription),
    ctaPrimaryLabel: normalizeString(
      value.ctaPrimaryLabel,
      defaults.ctaPrimaryLabel,
    ),
    ctaSecondaryLabel: normalizeString(
      value.ctaSecondaryLabel,
      defaults.ctaSecondaryLabel,
    ),
    metaTitle: normalizeString(value.metaTitle, defaults.metaTitle),
    metaDescription: normalizeString(
      value.metaDescription,
      defaults.metaDescription,
    ),
    visible: normalizeBoolean(value.visible, defaults.visible),
  };
}

export function getDefaultContentPagesSettings(): ContentPagesSettings {
  return JSON.parse(
    JSON.stringify(DEFAULT_CONTENT_PAGES_SETTINGS),
  ) as ContentPagesSettings;
}

export function normalizeContentPagesSettings(value: unknown): ContentPagesSettings {
  const source = isRecord(value) ? value : {};
  const defaults = getDefaultContentPagesSettings();

  const contact = isRecord(source.contact) ? source.contact : {};
  const faq = isRecord(source.faq) ? source.faq : {};
  const about = isRecord(source.about) ? source.about : {};

  return {
    terms: normalizeLegalPage("terms", source.terms),
    privacy: normalizeLegalPage("privacy", source.privacy),
    returns: normalizeLegalPage("returns", source.returns),
    cookies: normalizeLegalPage("cookies", source.cookies),
    accessibility: normalizeLegalPage("accessibility", source.accessibility),
    contact: {
      title: normalizeString(contact.title, defaults.contact.title),
      description: normalizeString(
        contact.description,
        defaults.contact.description,
      ),
      heroImageUrl: normalizeString(
        contact.heroImageUrl,
        defaults.contact.heroImageUrl,
      ),
      getInTouchTitle: normalizeString(
        contact.getInTouchTitle,
        defaults.contact.getInTouchTitle,
      ),
      getInTouchDescription: normalizeString(
        contact.getInTouchDescription,
        defaults.contact.getInTouchDescription,
      ),
      formTitle: normalizeString(contact.formTitle, defaults.contact.formTitle),
      formDescription: normalizeString(
        contact.formDescription,
        defaults.contact.formDescription,
      ),
      headOfficeTitle: normalizeString(
        contact.headOfficeTitle,
        defaults.contact.headOfficeTitle,
      ),
      emailTitle: normalizeString(contact.emailTitle, defaults.contact.emailTitle),
      phoneTitle: normalizeString(contact.phoneTitle, defaults.contact.phoneTitle),
      hoursTitle: normalizeString(contact.hoursTitle, defaults.contact.hoursTitle),
      supportHours: normalizeString(
        contact.supportHours,
        defaults.contact.supportHours,
      ),
      showMap: normalizeBoolean(contact.showMap, defaults.contact.showMap),
      mapTitle: normalizeString(contact.mapTitle, defaults.contact.mapTitle),
      mapDescription: normalizeString(
        contact.mapDescription,
        defaults.contact.mapDescription,
      ),
      mapProvider: normalizeMapProvider(
        contact.mapProvider,
        defaults.contact.mapProvider,
      ),
      mapAddress: normalizeString(
        contact.mapAddress,
        normalizeString(contact.mapQuery, defaults.contact.mapAddress),
      ),
      mapLatitude: normalizeString(
        contact.mapLatitude,
        defaults.contact.mapLatitude,
      ),
      mapLongitude: normalizeString(
        contact.mapLongitude,
        defaults.contact.mapLongitude,
      ),
      mapZoom: normalizeNumber(contact.mapZoom, defaults.contact.mapZoom, 1, 20),
      mapHeight: normalizeNumber(
        contact.mapHeight,
        defaults.contact.mapHeight,
        220,
        720,
      ),
      mapEmbedUrl: normalizeString(contact.mapEmbedUrl, defaults.contact.mapEmbedUrl),
      mapButtonLabel: normalizeString(
        contact.mapButtonLabel,
        defaults.contact.mapButtonLabel,
      ),
      showSocialLinks: normalizeBoolean(
        contact.showSocialLinks,
        defaults.contact.showSocialLinks,
      ),
      visible: normalizeBoolean(contact.visible, defaults.contact.visible),
    },
    faq: {
      title: normalizeString(faq.title, defaults.faq.title),
      subtitle: normalizeString(faq.subtitle, defaults.faq.subtitle),
      visible: typeof faq.visible === "boolean" ? faq.visible : defaults.faq.visible,
      items: normalizeFaqItems(faq.items),
    },
    about: normalizeAboutPage(about, defaults.about),
    "affiliate-terms": normalizeLegalPage(
      "affiliate-terms",
      source["affiliate-terms"],
    ),
    customPages: normalizeCustomPages(source.customPages),
  };
}
